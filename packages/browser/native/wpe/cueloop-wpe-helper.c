/*
 * cueloop-wpe-helper: a headless WPE WebKit (WPEPlatform API) renderer for
 * @cueloop/browser. It owns one WebKit web context and any number of pages,
 * and talks to its parent over stdin/stdout.
 *
 * Wire format, both directions: one JSON object per line. When the object
 * carries "bytes": N, exactly N raw bytes follow the newline (artifact HTML on
 * the way in, an encoded frame on the way out).
 *
 * Frames come from a capture-capable WPEView subclass: WebKit hands every
 * rendered buffer and its damage rectangles to render_buffer, the view copies
 * only the damaged rows of the SHM buffer into a retained frame surface and
 * reports the damage as an unsolicited "frame" event. Captures encode that
 * retained surface, so no screenshot round trip goes through the web process.
 */

#include <cairo.h>
#include <png.h>

/*
 * A <select> whose page sets its background or border is drawn by WebKit as a
 * "menulist-button": the page's box plus a drop-down arrow. WebKit's Adwaita
 * theme draws that part with MenuListAdwaita, which paints a full themed
 * button over the page's background and border (MenuListAdwaita::draw calls
 * ButtonControlAdwaita::drawButton for both parts). This script finds those
 * selects the way WebKit does - computed background or border differs from an
 * unstyled select in the same document, measured at document start before any
 * page script - turns their native appearance off and draws the arrow as a
 * background layer in the select's text color. The marker lives in the
 * isolated world; the inline style is the one change the page can see.
 */
#define AUTHOR_STYLED_SELECT_SCRIPT \
    "(()=>{" \
    "const keys=['backgroundColor','backgroundImage','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth'," \
    "'borderTopStyle','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor','borderTopLeftRadius'];" \
    "const measure=()=>{const root=document.documentElement;if(!root)return null;" \
    "const probe=document.createElement('select');root.appendChild(probe);" \
    "const style=getComputedStyle(probe);const values=keys.map((key)=>style[key]);probe.remove();return values};" \
    "let unstyled=measure();" \
    "const arrow=(color)=>'url(\"data:image/svg+xml,'+encodeURIComponent(" \
    "\"<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6'><path d='M1 1l4 4 4-4' fill='none' stroke='\"+color+\"' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/></svg>\")+'\")';" \
    "globalThis.cueloopMatchAuthorStyledSelects=()=>{" \
    "if(!unstyled)unstyled=measure();if(!unstyled)return;" \
    "for(const select of document.querySelectorAll('select')){" \
    "if(select.multiple||select.size>1||select.cueloopAuthorStyled)continue;" \
    "const style=getComputedStyle(select);" \
    "if(style.appearance==='none'||keys.every((key,index)=>style[key]===unstyled[index]))continue;" \
    "select.cueloopAuthorStyled=true;" \
    "const layered=(own,page)=>style.backgroundImage==='none'?own:own+','+page;" \
    "select.style.setProperty('appearance','none','important');" \
    "select.style.setProperty('background-image',layered(arrow(style.color),style.backgroundImage));" \
    "select.style.setProperty('background-repeat',layered('no-repeat',style.backgroundRepeat));" \
    "select.style.setProperty('background-position',layered('right 12px center',style.backgroundPosition));" \
    "select.style.setProperty('background-size',layered('10px 6px',style.backgroundSize));" \
    "select.style.setProperty('padding-inline-end','calc('+style.paddingInlineEnd+' + 22px)')}};" \
    "addEventListener('DOMContentLoaded',()=>globalThis.cueloopMatchAuthorStyledSelects())})();"

/* WebEventFactoryWPE multiplies precise mouse scroll deltas by this */
#define WPE_MOUSE_SCROLL_MULTIPLIER 2.5
#include <errno.h>
#include <json-glib/json-glib.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <unistd.h>
#include <wpe/webkit.h>
#include <wpe/wpe-platform.h>

#define ARTIFACT_URL "https://artifact.cueloop.invalid/"
#define DOM_BRIDGE_WORLD "cueloop-dom-bridge"
#define FRAME_INTERVAL_USEC (G_USEC_PER_SEC / 60)
/* after the page has painted twice, a frame still in flight lands within two compositor ticks */
static guint capture_quiet_ms = 34;
#define LOAD_TIMEOUT_MS 15000

typedef struct _Page Page;

static gboolean trace_enabled;
#define TRACE(...) do { if (trace_enabled) { g_printerr("[%.1f] ", g_get_monotonic_time() / 1000.0); g_printerr(__VA_ARGS__); g_printerr("\n"); } } while (0)

static GMainLoop *main_loop;
static WPEDisplay *capture_display;
static WebKitWebContext *web_context;
static WebKitUserContentFilter *network_filter;
static GHashTable *pages_by_id;
static GString *input_buffer;

/* ------------------------------------------------------------------------ */
/* output                                                                   */

static void write_all(const void *data, gsize length)
{
    const guint8 *cursor = data;
    while (length > 0) {
        ssize_t written = write(STDOUT_FILENO, cursor, length);
        if (written < 0) {
            if (errno == EINTR)
                continue;
            /* the parent is gone: nobody is left to render for */
            _exit(0);
        }
        cursor += written;
        length -= (gsize)written;
    }
}

static void send_message(JsonBuilder *builder, const guint8 *payload, gsize payload_length)
{
    if (payload) {
        json_builder_set_member_name(builder, "bytes");
        json_builder_add_int_value(builder, (gint64)payload_length);
    }
    json_builder_end_object(builder);
    JsonNode *root = json_builder_get_root(builder);
    g_autofree char *text = json_to_string(root, FALSE);
    json_node_unref(root);
    write_all(text, strlen(text));
    write_all("\n", 1);
    if (payload && payload_length)
        write_all(payload, payload_length);
}

static JsonBuilder *begin_reply(gint64 request_id, gboolean ok)
{
    JsonBuilder *builder = json_builder_new();
    json_builder_begin_object(builder);
    json_builder_set_member_name(builder, "id");
    json_builder_add_int_value(builder, request_id);
    json_builder_set_member_name(builder, "ok");
    json_builder_add_boolean_value(builder, ok);
    return builder;
}

static void reply_error(gint64 request_id, const char *message)
{
    g_autoptr(JsonBuilder) builder = begin_reply(request_id, FALSE);
    json_builder_set_member_name(builder, "error");
    json_builder_add_string_value(builder, message ? message : "unknown error");
    send_message(builder, NULL, 0);
}

static void reply_ok(gint64 request_id)
{
    g_autoptr(JsonBuilder) builder = begin_reply(request_id, TRUE);
    send_message(builder, NULL, 0);
}

/* ------------------------------------------------------------------------ */
/* pages                                                                    */

typedef struct {
    gint64 request_id;
    guint64 frame_at_request;
    gboolean raw;
    guint quiet_timeout;
} PendingCapture;

struct _Page {
    gint64 id;
    WebKitWebView *web_view;
    WPEView *view;
    WebKitNetworkSession *network_session;
    WebKitInputMethodContext *input_method;
    cairo_surface_t *frame;
    guint64 frame_sequence;
    GBytes *encoded_frame;
    guint64 encoded_sequence;
    /* button and key events handed to WebKit, which delivers them asynchronously */
    guint64 discrete_inputs_queued;
    guint64 damaged_pixels_total;
    GPtrArray *pending_captures;
    gint64 open_request_id;
    guint load_timeout;
    gboolean loaded;
    guint first_frame_timeout;
    guint pressed_buttons;
    WebKitOptionMenu *option_menu;
    int option_menu_index;
    WebKitRectangle option_menu_rect;
    gboolean closed;
};

static void page_reply_open(Page *page, const char *error);

static void page_finish_capture(Page *page, PendingCapture *capture);

/* ------------------------------------------------------------------------ */
/* CueloopCaptureView: a WPEView whose buffers are kept, not discarded       */

#define CUELOOP_TYPE_CAPTURE_VIEW (cueloop_capture_view_get_type())
G_DECLARE_FINAL_TYPE(CueloopCaptureView, cueloop_capture_view, CUELOOP, CAPTURE_VIEW, WPEView)

struct _CueloopCaptureView {
    WPEView parent_instance;
    WPEBuffer *pending_buffer;
    WPEBuffer *committed_buffer;
    GSource *frame_source;
    gint64 last_frame_time;
    Page *page;
};

G_DEFINE_FINAL_TYPE(CueloopCaptureView, cueloop_capture_view, WPE_TYPE_VIEW)

static gboolean frame_source_dispatch(GSource *source, GSourceFunc callback, gpointer user_data)
{
    if (g_source_get_ready_time(source) == -1)
        return G_SOURCE_CONTINUE;
    g_source_set_ready_time(source, -1);
    return callback(user_data);
}

static GSourceFuncs frame_source_funcs = { NULL, NULL, frame_source_dispatch, NULL, NULL, NULL };

static gboolean capture_view_present(gpointer user_data)
{
    CueloopCaptureView *self = user_data;
    WPEView *view = WPE_VIEW(self);
    if (self->committed_buffer) {
        wpe_view_buffer_released(view, self->committed_buffer);
        g_clear_object(&self->committed_buffer);
    }
    self->committed_buffer = g_steal_pointer(&self->pending_buffer);
    if (self->committed_buffer)
        wpe_view_buffer_rendered(view, self->committed_buffer);
    return G_SOURCE_CONTINUE;
}

static void emit_frame_event(Page *page, const WPERectangle *rects, guint n_rects, int width, int height, guint64 damaged_pixels)
{
    g_autoptr(JsonBuilder) builder = json_builder_new();
    json_builder_begin_object(builder);
    json_builder_set_member_name(builder, "event");
    json_builder_add_string_value(builder, "frame");
    json_builder_set_member_name(builder, "page");
    json_builder_add_int_value(builder, page->id);
    json_builder_set_member_name(builder, "sequence");
    json_builder_add_int_value(builder, (gint64)page->frame_sequence);
    json_builder_set_member_name(builder, "width");
    json_builder_add_int_value(builder, width);
    json_builder_set_member_name(builder, "height");
    json_builder_add_int_value(builder, height);
    json_builder_set_member_name(builder, "damagedPixels");
    json_builder_add_int_value(builder, (gint64)damaged_pixels);
    json_builder_set_member_name(builder, "damage");
    json_builder_begin_array(builder);
    for (guint index = 0; index < n_rects && index < 16; index++) {
        json_builder_begin_array(builder);
        json_builder_add_int_value(builder, rects[index].x);
        json_builder_add_int_value(builder, rects[index].y);
        json_builder_add_int_value(builder, rects[index].width);
        json_builder_add_int_value(builder, rects[index].height);
        json_builder_end_array(builder);
    }
    json_builder_end_array(builder);
    send_message(builder, NULL, 0);
}

/* Wait for a producer's rendering fence; SHM buffers carry none. */
static void wait_rendering_fence(WPEBuffer *buffer)
{
    int fence = wpe_buffer_get_rendering_fence(buffer);
    if (fence < 0)
        return;
    struct pollfd descriptor = { .fd = fence, .events = POLLIN };
    while (poll(&descriptor, 1, 1000) < 0 && errno == EINTR) { }
}

static gboolean capture_view_render_buffer(WPEView *view, WPEBuffer *buffer, const WPERectangle *damage_rects, guint n_damage_rects, GError **error)
{
    CueloopCaptureView *self = CUELOOP_CAPTURE_VIEW(view);
    Page *page = self->page;
    int width = wpe_buffer_get_width(buffer);
    int height = wpe_buffer_get_height(buffer);
    guint64 damaged_pixels = 0;

    if (page && !page->closed) {
        gboolean full = FALSE;
        if (!page->frame || cairo_image_surface_get_width(page->frame) != width || cairo_image_surface_get_height(page->frame) != height) {
            g_clear_pointer(&page->frame, cairo_surface_destroy);
            page->frame = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, width, height);
            full = TRUE;
        }

        wait_rendering_fence(buffer);
        const guint8 *source_pixels;
        gsize source_size;
        guint source_stride;
        GBytes *imported = NULL;
        if (WPE_IS_BUFFER_SHM(buffer)) {
            /* ARGB8888 premultiplied, native endian: byte-identical to CAIRO_FORMAT_ARGB32 */
            source_pixels = g_bytes_get_data(wpe_buffer_shm_get_data(WPE_BUFFER_SHM(buffer)), &source_size);
            source_stride = wpe_buffer_shm_get_stride(WPE_BUFFER_SHM(buffer));
        } else {
            /* DMA-BUF: a read back through the platform, the one full-frame path */
            imported = wpe_buffer_import_to_pixels(buffer, error);
            if (!imported)
                return FALSE;
            source_pixels = g_bytes_get_data(imported, &source_size);
            source_stride = (guint)width * 4;
            full = TRUE;
        }

        cairo_surface_flush(page->frame);
        guint8 *target_pixels = cairo_image_surface_get_data(page->frame);
        int target_stride = cairo_image_surface_get_stride(page->frame);
        double scale = wpe_view_get_scale(view);
        WPERectangle whole = { 0, 0, width, height };
        const WPERectangle *rects = damage_rects;
        guint n_rects = n_damage_rects;
        if (full || n_rects == 0) {
            rects = &whole;
            n_rects = 1;
            scale = 1;
        }
        for (guint index = 0; index < n_rects; index++) {
            /* damage arrives in logical pixels; buffers are device pixels */
            int x0 = CLAMP((int)(rects[index].x * scale), 0, width);
            int y0 = CLAMP((int)(rects[index].y * scale), 0, height);
            int x1 = CLAMP((int)((rects[index].x + rects[index].width) * scale + 0.999), 0, width);
            int y1 = CLAMP((int)((rects[index].y + rects[index].height) * scale + 0.999), 0, height);
            if (x1 <= x0 || y1 <= y0)
                continue;
            gsize row_bytes = (gsize)(x1 - x0) * 4;
            for (int row = y0; row < y1; row++) {
                if ((gsize)row * source_stride + (gsize)x1 * 4 > source_size)
                    break;
                memcpy(target_pixels + (gsize)row * target_stride + (gsize)x0 * 4, source_pixels + (gsize)row * source_stride + (gsize)x0 * 4, row_bytes);
            }
            damaged_pixels += (guint64)(x1 - x0) * (guint64)(y1 - y0);
        }
        cairo_surface_mark_dirty(page->frame);
        g_clear_pointer(&imported, g_bytes_unref);

        page->frame_sequence++;
        TRACE("page %ld frame %lu damaged %lu", (long)page->id, (unsigned long)page->frame_sequence, (unsigned long)damaged_pixels);
        page->damaged_pixels_total += damaged_pixels;
        emit_frame_event(page, damage_rects, n_damage_rects, width, height, damaged_pixels);
        if (page->loaded && page->open_request_id)
            page_reply_open(page, NULL);
    }

    g_set_object(&self->pending_buffer, buffer);
    gint64 now = g_get_monotonic_time();
    if (!self->last_frame_time)
        self->last_frame_time = now;
    gint64 next = self->last_frame_time + FRAME_INTERVAL_USEC;
    self->last_frame_time = now;
    g_source_set_ready_time(self->frame_source, next <= now ? 0 : next);

    if (page && !page->closed && page->pending_captures->len) {
        /* the newest frame answers every capture that was waiting for one */
        for (guint index = 0; index < page->pending_captures->len;) {
            PendingCapture *capture = g_ptr_array_index(page->pending_captures, index);
            if (capture->quiet_timeout && page->frame_sequence > capture->frame_at_request) {
                g_ptr_array_remove_index(page->pending_captures, index);
                page_finish_capture(page, capture);
            } else
                index++;
        }
    }
    return TRUE;
}

static void capture_view_toplevel_changed(WPEView *view, GParamSpec *pspec, gpointer user_data)
{
    WPEToplevel *toplevel = wpe_view_get_toplevel(view);
    if (!toplevel) {
        wpe_view_focus_out(view);
        wpe_view_unmap(view);
        return;
    }
    int width, height;
    wpe_toplevel_get_size(toplevel, &width, &height);
    if (width && height)
        wpe_view_resized(view, width, height);
    wpe_view_map(view);
}

static void cueloop_capture_view_constructed(GObject *object)
{
    G_OBJECT_CLASS(cueloop_capture_view_parent_class)->constructed(object);
    CueloopCaptureView *self = CUELOOP_CAPTURE_VIEW(object);
    g_signal_connect(object, "notify::toplevel", G_CALLBACK(capture_view_toplevel_changed), NULL);
    self->frame_source = g_source_new(&frame_source_funcs, sizeof(GSource));
    g_source_set_name(self->frame_source, "cueloop capture view frame timer");
    g_source_set_callback(self->frame_source, capture_view_present, object, NULL);
    g_source_attach(self->frame_source, NULL);
    g_source_set_ready_time(self->frame_source, -1);
}

static void cueloop_capture_view_dispose(GObject *object)
{
    CueloopCaptureView *self = CUELOOP_CAPTURE_VIEW(object);
    if (self->frame_source) {
        g_source_destroy(self->frame_source);
        g_clear_pointer(&self->frame_source, g_source_unref);
    }
    g_clear_object(&self->pending_buffer);
    g_clear_object(&self->committed_buffer);
    G_OBJECT_CLASS(cueloop_capture_view_parent_class)->dispose(object);
}

static void cueloop_capture_view_class_init(CueloopCaptureViewClass *klass)
{
    G_OBJECT_CLASS(klass)->constructed = cueloop_capture_view_constructed;
    G_OBJECT_CLASS(klass)->dispose = cueloop_capture_view_dispose;
    WPE_VIEW_CLASS(klass)->render_buffer = capture_view_render_buffer;
}

static void cueloop_capture_view_init(CueloopCaptureView *self) { }

/* ------------------------------------------------------------------------ */
/* CueloopCaptureToplevel                                                    */

#define CUELOOP_TYPE_CAPTURE_TOPLEVEL (cueloop_capture_toplevel_get_type())
G_DECLARE_FINAL_TYPE(CueloopCaptureToplevel, cueloop_capture_toplevel, CUELOOP, CAPTURE_TOPLEVEL, WPEToplevel)
struct _CueloopCaptureToplevel { WPEToplevel parent_instance; };
G_DEFINE_FINAL_TYPE(CueloopCaptureToplevel, cueloop_capture_toplevel, WPE_TYPE_TOPLEVEL)

static gboolean resize_each_view(WPEToplevel *toplevel, WPEView *view, gpointer user_data)
{
    int width, height;
    wpe_toplevel_get_size(toplevel, &width, &height);
    wpe_view_resized(view, width, height);
    return FALSE;
}

static gboolean capture_toplevel_resize(WPEToplevel *toplevel, int width, int height)
{
    wpe_toplevel_resized(toplevel, width, height);
    wpe_toplevel_foreach_view(toplevel, resize_each_view, NULL);
    return TRUE;
}

static void cueloop_capture_toplevel_constructed(GObject *object)
{
    G_OBJECT_CLASS(cueloop_capture_toplevel_parent_class)->constructed(object);
    wpe_toplevel_state_changed(WPE_TOPLEVEL(object), WPE_TOPLEVEL_STATE_ACTIVE);
}

static void cueloop_capture_toplevel_class_init(CueloopCaptureToplevelClass *klass)
{
    G_OBJECT_CLASS(klass)->constructed = cueloop_capture_toplevel_constructed;
    WPE_TOPLEVEL_CLASS(klass)->resize = capture_toplevel_resize;
}

static void cueloop_capture_toplevel_init(CueloopCaptureToplevel *self) { }

/* ------------------------------------------------------------------------ */
/* CueloopCaptureDisplay: no EGL, no DRM device, so WebKit renders to SHM    */

#define CUELOOP_TYPE_CAPTURE_DISPLAY (cueloop_capture_display_get_type())
G_DECLARE_FINAL_TYPE(CueloopCaptureDisplay, cueloop_capture_display, CUELOOP, CAPTURE_DISPLAY, WPEDisplay)
struct _CueloopCaptureDisplay { WPEDisplay parent_instance; WPEKeymap *keymap; };
G_DEFINE_FINAL_TYPE(CueloopCaptureDisplay, cueloop_capture_display, WPE_TYPE_DISPLAY)

static gboolean capture_display_connect(WPEDisplay *display, GError **error) { return TRUE; }

static WPEView *capture_display_create_view(WPEDisplay *display)
{
    return WPE_VIEW(g_object_new(CUELOOP_TYPE_CAPTURE_VIEW, "display", display, NULL));
}

static WPEToplevel *capture_display_create_toplevel(WPEDisplay *display, guint max_views)
{
    return WPE_TOPLEVEL(g_object_new(CUELOOP_TYPE_CAPTURE_TOPLEVEL, "display", display, NULL));
}

static gpointer capture_display_get_egl_display(WPEDisplay *display, GError **error)
{
    g_set_error_literal(error, WPE_DISPLAY_ERROR, WPE_DISPLAY_ERROR_NOT_SUPPORTED, "the capture display renders to shared memory");
    return NULL;
}

static WPEDRMDevice *capture_display_get_drm_device(WPEDisplay *display) { return NULL; }

static WPEKeymap *capture_display_get_keymap(WPEDisplay *display)
{
    CueloopCaptureDisplay *self = CUELOOP_CAPTURE_DISPLAY(display);
    if (!self->keymap)
        self->keymap = wpe_keymap_xkb_new();
    return self->keymap;
}

static void cueloop_capture_display_class_init(CueloopCaptureDisplayClass *klass)
{
    WPEDisplayClass *display_class = WPE_DISPLAY_CLASS(klass);
    display_class->connect = capture_display_connect;
    display_class->create_view = capture_display_create_view;
    display_class->create_toplevel = capture_display_create_toplevel;
    display_class->get_egl_display = capture_display_get_egl_display;
    display_class->get_drm_device = capture_display_get_drm_device;
    display_class->get_keymap = capture_display_get_keymap;
}

static void cueloop_capture_display_init(CueloopCaptureDisplay *self) { }

/* ------------------------------------------------------------------------ */
/* CueloopTextInput: commits page text the way an input method would         */

#define CUELOOP_TYPE_TEXT_INPUT (cueloop_text_input_get_type())
G_DECLARE_FINAL_TYPE(CueloopTextInput, cueloop_text_input, CUELOOP, TEXT_INPUT, WebKitInputMethodContext)
struct _CueloopTextInput { WebKitInputMethodContext parent_instance; };
G_DEFINE_FINAL_TYPE(CueloopTextInput, cueloop_text_input, WEBKIT_TYPE_INPUT_METHOD_CONTEXT)
static void cueloop_text_input_class_init(CueloopTextInputClass *klass) { }
static void cueloop_text_input_init(CueloopTextInput *self) { }

/* ------------------------------------------------------------------------ */
/* page lifecycle                                                           */

static void pending_capture_free(PendingCapture *capture)
{
    if (capture->quiet_timeout)
        g_source_remove(capture->quiet_timeout);
    g_free(capture);
}

static int png_compression_level = 6;
static int png_filters = PNG_FILTER_NONE;

static void append_png_bytes(png_structp png, png_bytep data, png_size_t length)
{
    g_byte_array_append(png_get_io_ptr(png), data, (guint)length);
}

static void flush_png_bytes(png_structp png) { }

/*
 * PNG for the terminal encoder: straight RGBA from cairo's premultiplied
 * ARGB32, unfiltered rows at deflate level 6: on UI frames this measured
 * about twice as fast and smaller than cairo's adaptive-filter writer.
 * CUELOOP_WPE_PNG_LEVEL and CUELOOP_WPE_PNG_FILTERS override it.
 */
static GBytes *encode_png(cairo_surface_t *surface)
{
    int width = cairo_image_surface_get_width(surface);
    int height = cairo_image_surface_get_height(surface);
    int stride = cairo_image_surface_get_stride(surface);
    const guint8 *pixels = cairo_image_surface_get_data(surface);
    GByteArray *output = g_byte_array_sized_new((guint)(width * height / 4));
    png_structp png = png_create_write_struct(PNG_LIBPNG_VER_STRING, NULL, NULL, NULL);
    png_infop info = png_create_info_struct(png);
    guint8 *row = g_malloc((gsize)width * 4);
    if (setjmp(png_jmpbuf(png))) {
        png_destroy_write_struct(&png, &info);
        g_free(row);
        g_byte_array_unref(output);
        return NULL;
    }
    png_set_write_fn(png, output, append_png_bytes, flush_png_bytes);
    png_set_compression_level(png, png_compression_level);
    png_set_filter(png, PNG_FILTER_TYPE_BASE, png_filters);
    png_set_IHDR(png, info, (png_uint_32)width, (png_uint_32)height, 8, PNG_COLOR_TYPE_RGB_ALPHA, PNG_INTERLACE_NONE, PNG_COMPRESSION_TYPE_BASE, PNG_FILTER_TYPE_BASE);
    png_write_info(png, info);
    for (int y = 0; y < height; y++) {
        const guint32 *source = (const guint32 *)(pixels + (gsize)y * stride);
        guint8 *target = row;
        for (int x = 0; x < width; x++) {
            guint32 argb = source[x];
            guint alpha = argb >> 24;
            guint red = (argb >> 16) & 0xff, green = (argb >> 8) & 0xff, blue = argb & 0xff;
            if (alpha && alpha != 255) {
                red = (red * 255 + alpha / 2) / alpha;
                green = (green * 255 + alpha / 2) / alpha;
                blue = (blue * 255 + alpha / 2) / alpha;
            }
            target[0] = (guint8)red;
            target[1] = (guint8)green;
            target[2] = (guint8)blue;
            target[3] = (guint8)alpha;
            target += 4;
        }
        png_write_row(png, row);
    }
    png_write_end(png, info);
    png_destroy_write_struct(&png, &info);
    g_free(row);
    return g_byte_array_free_to_bytes(output);
}

static void page_finish_capture(Page *page, PendingCapture *capture)
{
    if (capture->quiet_timeout) {
        g_source_remove(capture->quiet_timeout);
        capture->quiet_timeout = 0;
    }
    if (!page->frame) {
        reply_error(capture->request_id, "no frame has been rendered yet");
        pending_capture_free(capture);
        return;
    }
    gint64 started = g_get_monotonic_time();
    g_autoptr(JsonBuilder) builder = begin_reply(capture->request_id, TRUE);
    json_builder_set_member_name(builder, "width");
    json_builder_add_int_value(builder, cairo_image_surface_get_width(page->frame));
    json_builder_set_member_name(builder, "height");
    json_builder_add_int_value(builder, cairo_image_surface_get_height(page->frame));
    json_builder_set_member_name(builder, "sequence");
    json_builder_add_int_value(builder, (gint64)page->frame_sequence);
    cairo_surface_flush(page->frame);
    if (capture->raw) {
        json_builder_set_member_name(builder, "stride");
        json_builder_add_int_value(builder, cairo_image_surface_get_stride(page->frame));
        json_builder_set_member_name(builder, "format");
        json_builder_add_string_value(builder, "argb32-premultiplied");
        gsize length = (gsize)cairo_image_surface_get_stride(page->frame) * cairo_image_surface_get_height(page->frame);
        send_message(builder, cairo_image_surface_get_data(page->frame), length);
    } else {
        /* an unchanged frame reuses its encoding */
        if (!page->encoded_frame || page->encoded_sequence != page->frame_sequence) {
            g_clear_pointer(&page->encoded_frame, g_bytes_unref);
            page->encoded_frame = encode_png(page->frame);
            page->encoded_sequence = page->frame_sequence;
        }
        if (!page->encoded_frame) {
            g_object_unref(g_steal_pointer(&builder));
            reply_error(capture->request_id, "PNG encoding failed");
            pending_capture_free(capture);
            return;
        }
        json_builder_set_member_name(builder, "format");
        json_builder_add_string_value(builder, "png");
        json_builder_set_member_name(builder, "encodeMicroseconds");
        json_builder_add_int_value(builder, g_get_monotonic_time() - started);
        gsize encoded_length;
        const guint8 *encoded = g_bytes_get_data(page->encoded_frame, &encoded_length);
        send_message(builder, encoded, encoded_length);
    }
    pending_capture_free(capture);
}

static gboolean capture_quiet_elapsed(gpointer user_data)
{
    PendingCapture *capture = user_data;
    capture->quiet_timeout = 0;
    Page *page = NULL;
    GHashTableIter iterator;
    gpointer key, value;
    g_hash_table_iter_init(&iterator, pages_by_id);
    while (g_hash_table_iter_next(&iterator, &key, &value)) {
        Page *candidate = value;
        if (g_ptr_array_find(candidate->pending_captures, capture, NULL)) {
            page = candidate;
            break;
        }
    }
    if (page) {
        g_ptr_array_remove(page->pending_captures, capture);
        page_finish_capture(page, capture);
    }
    return G_SOURCE_REMOVE;
}

static void page_destroy(Page *page)
{
    page->closed = TRUE;
    while (page->pending_captures->len) {
        PendingCapture *capture = g_ptr_array_steal_index(page->pending_captures, 0);
        reply_error(capture->request_id, "page closed");
        pending_capture_free(capture);
    }
    g_ptr_array_unref(page->pending_captures);
    if (page->load_timeout)
        g_source_remove(page->load_timeout);
    if (page->first_frame_timeout)
        g_source_remove(page->first_frame_timeout);
    if (page->option_menu) {
        webkit_option_menu_close(page->option_menu);
        g_clear_object(&page->option_menu);
    }
    if (page->view)
        CUELOOP_CAPTURE_VIEW(page->view)->page = NULL;
    if (page->web_view) {
        g_signal_handlers_disconnect_by_data(page->web_view, page);
        webkit_web_view_try_close(page->web_view);
        g_object_unref(page->web_view);
    }
    g_clear_object(&page->input_method);
    g_clear_object(&page->network_session);
    g_clear_pointer(&page->frame, cairo_surface_destroy);
    g_clear_pointer(&page->encoded_frame, g_bytes_unref);
    g_free(page);
}

static void schedule_spare_page(void);

static void page_reply_open(Page *page, const char *error)
{
    TRACE("page %ld open reply %s", (long)page->id, error ? error : "ok");
    if (!page->open_request_id)
        return;
    gint64 request_id = page->open_request_id;
    page->open_request_id = 0;
    if (page->load_timeout) {
        g_source_remove(page->load_timeout);
        page->load_timeout = 0;
    }
    if (page->first_frame_timeout) {
        g_source_remove(page->first_frame_timeout);
        page->first_frame_timeout = 0;
    }
    if (error) {
        reply_error(request_id, error);
        g_hash_table_remove(pages_by_id, &page->id);
        return;
    }
    g_autoptr(JsonBuilder) builder = begin_reply(request_id, TRUE);
    json_builder_set_member_name(builder, "page");
    json_builder_add_int_value(builder, page->id);
    json_builder_set_member_name(builder, "webProcessPid");
    json_builder_add_int_value(builder, 0);
    send_message(builder, NULL, 0);
}

/* a page that never draws (nothing visible changed) still opens */
#define FIRST_FRAME_TIMEOUT_MS 500

static gboolean page_first_frame_timed_out(gpointer user_data)
{
    Page *page = user_data;
    page->first_frame_timeout = 0;
    page_reply_open(page, NULL);
    return G_SOURCE_REMOVE;
}

static gboolean page_load_timed_out(gpointer user_data)
{
    Page *page = user_data;
    page->load_timeout = 0;
    page_reply_open(page, "page load timed out");
    return G_SOURCE_REMOVE;
}

static void page_load_changed(WebKitWebView *web_view, WebKitLoadEvent load_event, Page *page)
{
    TRACE("page %ld load event %d uri %s", (long)page->id, load_event, webkit_web_view_get_uri(web_view));
    if (load_event == WEBKIT_LOAD_FINISHED && !page->loaded && g_strcmp0(webkit_web_view_get_uri(web_view), ARTIFACT_URL) == 0) {
        page->loaded = TRUE;
        /*
         * Open answers once the loaded page has also drawn: a view shown moments
         * ago (a spare page) drops wheel input until its first frame, and the
         * first capture needs that frame anyway.
         */
        if (page->frame_sequence > 0)
            page_reply_open(page, NULL);
        else
            page->first_frame_timeout = g_timeout_add(FIRST_FRAME_TIMEOUT_MS, page_first_frame_timed_out, page);
    }
}

static gboolean page_load_failed(WebKitWebView *web_view, WebKitLoadEvent load_event, char *failing_uri, GError *error, Page *page)
{
    /* the spare page's empty document, replaced by the artifact */
    if (error && g_error_matches(error, WEBKIT_NETWORK_ERROR, WEBKIT_NETWORK_ERROR_CANCELLED))
        return FALSE;
    if (!page->loaded && g_strcmp0(failing_uri, ARTIFACT_URL) == 0)
        page_reply_open(page, error ? error->message : "load failed");
    return FALSE;
}

static gboolean page_decide_policy(WebKitWebView *web_view, WebKitPolicyDecision *decision, WebKitPolicyDecisionType type, Page *page)
{
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
        WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(WEBKIT_NAVIGATION_POLICY_DECISION(decision));
        const char *uri = webkit_uri_request_get_uri(webkit_navigation_action_get_request(action));
        /* the artifact and its own fragments only: no external or file navigation */
        if (g_str_has_prefix(uri, ARTIFACT_URL) && (uri[strlen(ARTIFACT_URL)] == '\0' || uri[strlen(ARTIFACT_URL)] == '#'))
            webkit_policy_decision_use(decision);
        else if (g_str_has_prefix(uri, "about:"))
            webkit_policy_decision_use(decision);
        else
            webkit_policy_decision_ignore(decision);
        return TRUE;
    }
    if (type == WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) {
        webkit_policy_decision_ignore(decision);
        return TRUE;
    }
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) {
        WebKitResponsePolicyDecision *response = WEBKIT_RESPONSE_POLICY_DECISION(decision);
        if (!webkit_response_policy_decision_is_mime_type_supported(response)) {
            /* would be a download */
            webkit_policy_decision_ignore(decision);
            return TRUE;
        }
    }
    return FALSE;
}


static WebKitWebView *page_create(WebKitWebView *web_view, WebKitNavigationAction *action, Page *page)
{
    return NULL; /* popups are denied */
}

static gboolean page_permission_request(WebKitWebView *web_view, WebKitPermissionRequest *request, Page *page)
{
    webkit_permission_request_deny(request);
    return TRUE;
}

static gboolean page_query_permission_state(WebKitWebView *web_view, WebKitPermissionStateQuery *query, Page *page)
{
    webkit_permission_state_query_finish(query, WEBKIT_PERMISSION_STATE_DENIED);
    return TRUE;
}

static gboolean page_script_dialog(WebKitWebView *web_view, WebKitScriptDialog *dialog, Page *page)
{
    return TRUE; /* alert, confirm and prompt resolve with their defaults, unseen */
}

static void download_started(WebKitNetworkSession *session, WebKitDownload *download, gpointer user_data)
{
    webkit_download_cancel(download);
}

static gboolean page_show_option_menu(WebKitWebView *web_view, WebKitOptionMenu *menu, WebKitRectangle *rectangle, Page *page)
{
    if (page->option_menu) {
        webkit_option_menu_close(page->option_menu);
        g_clear_object(&page->option_menu);
    }
    page->option_menu = g_object_ref(menu);
    page->option_menu_rect = *rectangle;
    page->option_menu_index = 0;
    guint count = webkit_option_menu_get_n_items(menu);
    for (guint index = 0; index < count; index++) {
        if (webkit_option_menu_item_is_selected(webkit_option_menu_get_item(menu, index)))
            page->option_menu_index = (int)index;
    }
    g_signal_connect_swapped(menu, "close", G_CALLBACK(g_nullify_pointer), &page->option_menu);
    return TRUE;
}

/* A page with its own fresh ephemeral session, network filter and settings. */
/*
 * Feature flags from CUELOOP_WPE_FEATURES="Identifier=1,Identifier=0", for
 * experiments; CUELOOP_WPE_LIST_FEATURES=1 prints every identifier to stderr.
 */
static void apply_feature_overrides(WebKitSettings *settings)
{
    g_autoptr(WebKitFeatureList) features = webkit_settings_get_all_features();
    const char *overrides = g_getenv("CUELOOP_WPE_FEATURES");
    g_auto(GStrv) pairs = overrides ? g_strsplit(overrides, ",", -1) : NULL;
    for (gsize index = 0; index < webkit_feature_list_get_length(features); index++) {
        WebKitFeature *feature = webkit_feature_list_get(features, index);
        const char *identifier = webkit_feature_get_identifier(feature);
        if (g_getenv("CUELOOP_WPE_LIST_FEATURES"))
            g_printerr("feature %s=%d\n", identifier, webkit_settings_get_feature_enabled(settings, feature));
        for (gsize pair = 0; pairs && pairs[pair]; pair++) {
            const char *equals = strchr(pairs[pair], '=');
            if (equals && strncmp(pairs[pair], identifier, (gsize)(equals - pairs[pair])) == 0 && strlen(identifier) == (gsize)(equals - pairs[pair]))
                webkit_settings_set_feature_enabled(settings, feature, equals[1] == '1');
        }
    }
}

static Page *create_page(int width, int height, double scale)
{
    Page *page = g_new0(Page, 1);
    page->pending_captures = g_ptr_array_new();

    page->network_session = webkit_network_session_new_ephemeral();
    WebKitNetworkProxySettings *proxy = webkit_network_proxy_settings_new("http://127.0.0.1:9", NULL);
    webkit_network_session_set_proxy_settings(page->network_session, WEBKIT_NETWORK_PROXY_MODE_CUSTOM, proxy);
    webkit_network_proxy_settings_free(proxy);
    g_signal_connect(page->network_session, "download-started", G_CALLBACK(download_started), NULL);

    WebKitUserContentManager *content_manager = webkit_user_content_manager_new();
    if (network_filter)
        webkit_user_content_manager_add_filter(content_manager, network_filter);
    /* frames carry no scrollbars, matching the Chrome adapter; an overlay scrollbar's fade also repaints forever */
    WebKitUserStyleSheet *hidden_scrollbars = webkit_user_style_sheet_new(
        "html{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}",
        WEBKIT_USER_CONTENT_INJECT_ALL_FRAMES, WEBKIT_USER_STYLE_LEVEL_USER, NULL, NULL);
    webkit_user_content_manager_add_style_sheet(content_manager, hidden_scrollbars);
    webkit_user_style_sheet_unref(hidden_scrollbars);
    /*
     * A user script keeps the DOM bridge world alive for the page's lifetime;
     * without one WebKit makes a fresh world, with fresh globals, for every
     * call. It also counts button and key events from document start, before
     * any page listener, so the adapter can wait for WebKit's queued input,
     * and it carries AUTHOR_STYLED_SELECT_SCRIPT.
     */
    WebKitUserScript *bridge_world_script = webkit_user_script_new_for_world(
        "globalThis.cueloopDiscreteInputsDelivered=0;"
        "for(const type of ['mousedown','mouseup','keydown','keyup'])"
        "addEventListener(type,()=>{globalThis.cueloopDiscreteInputsDelivered+=1},{capture:true});"
        AUTHOR_STYLED_SELECT_SCRIPT,
        WEBKIT_USER_CONTENT_INJECT_TOP_FRAME, WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, DOM_BRIDGE_WORLD, NULL, NULL);
    webkit_user_content_manager_add_script(content_manager, bridge_world_script);
    webkit_user_script_unref(bridge_world_script);

    WebKitSettings *settings = webkit_settings_new();
    apply_feature_overrides(settings);
    webkit_settings_set_enable_developer_extras(settings, FALSE);
    webkit_settings_set_javascript_can_open_windows_automatically(settings, FALSE);
    webkit_settings_set_enable_webgl(settings, FALSE);
    webkit_settings_set_enable_webaudio(settings, FALSE);
    webkit_settings_set_enable_media(settings, FALSE);
    webkit_settings_set_enable_media_stream(settings, FALSE);
    webkit_settings_set_enable_webrtc(settings, FALSE);
    webkit_settings_set_enable_page_cache(settings, FALSE);
    /* one wheel event, one scroll: a smooth-scroll animation would cost a dozen frames */
    webkit_settings_set_enable_smooth_scrolling(settings, FALSE);
    webkit_settings_set_allow_file_access_from_file_urls(settings, FALSE);
    webkit_settings_set_allow_universal_access_from_file_urls(settings, FALSE);
    webkit_settings_set_javascript_can_access_clipboard(settings, FALSE);

    page->web_view = WEBKIT_WEB_VIEW(g_object_new(WEBKIT_TYPE_WEB_VIEW,
        "display", capture_display,
        "web-context", web_context,
        "network-session", page->network_session,
        "user-content-manager", content_manager,
        "settings", settings,
        NULL));
    g_object_unref(content_manager);
    g_object_unref(settings);

    page->view = webkit_web_view_get_wpe_view(page->web_view);
    CUELOOP_CAPTURE_VIEW(page->view)->page = page;
    WPEToplevel *toplevel = wpe_view_get_toplevel(page->view);
    if (!toplevel) {
        WPEToplevel *created = capture_display_create_toplevel(capture_display, 1);
        wpe_view_set_toplevel(page->view, created);
        g_object_unref(created);
        toplevel = created;
    }
    wpe_toplevel_scale_changed(toplevel, scale);
    wpe_toplevel_resize(toplevel, width, height);
    wpe_view_set_visible(page->view, TRUE);
    wpe_view_focus_in(page->view);

    WebKitColor transparent = { 0, 0, 0, 0 };
    webkit_web_view_set_background_color(page->web_view, &transparent);

    page->input_method = g_object_new(CUELOOP_TYPE_TEXT_INPUT, NULL);
    webkit_web_view_set_input_method_context(page->web_view, page->input_method);

    g_signal_connect(page->web_view, "decide-policy", G_CALLBACK(page_decide_policy), page);
    g_signal_connect(page->web_view, "create", G_CALLBACK(page_create), page);
    g_signal_connect(page->web_view, "permission-request", G_CALLBACK(page_permission_request), page);
    g_signal_connect(page->web_view, "query-permission-state", G_CALLBACK(page_query_permission_state), page);
    g_signal_connect(page->web_view, "script-dialog", G_CALLBACK(page_script_dialog), page);
    g_signal_connect(page->web_view, "show-option-menu", G_CALLBACK(page_show_option_menu), page);

    return page;
}

/*
 * A spare page: a web view with its own ephemeral session whose web process
 * has already started (WebKit's sandbox setup and process launch are most of
 * an open). It holds an empty document at the artifact URL, so loading the
 * artifact is a same-site navigation that keeps that process. Nothing but the
 * empty document has run in it. CUELOOP_WPE_PREWARM=0 turns it off.
 */
static gboolean ready_sent;

/* the TS side's launch resolves on this */
static void send_ready(void)
{
    if (ready_sent)
        return;
    ready_sent = TRUE;
    g_autoptr(JsonBuilder) builder = json_builder_new();
    json_builder_begin_object(builder);
    json_builder_set_member_name(builder, "event");
    json_builder_add_string_value(builder, "ready");
    json_builder_set_member_name(builder, "pid");
    json_builder_add_int_value(builder, getpid());
    json_builder_set_member_name(builder, "webkitVersion");
    g_autofree char *version = g_strdup_printf("%u.%u.%u", webkit_get_major_version(), webkit_get_minor_version(), webkit_get_micro_version());
    json_builder_add_string_value(builder, version);
    send_message(builder, NULL, 0);
}

static Page *spare_page;
static guint spare_page_timer;
static gboolean prewarm_enabled = TRUE;

#define SPARE_PAGE_DELAY_MS 0
/* launch does not wait longer than this for the first spare page */
#define FIRST_SPARE_READY_TIMEOUT_MS 2000

/* launch waits for the first spare page, so the first open finds a started web process */
static void spare_page_load_changed(WebKitWebView *web_view, WebKitLoadEvent load_event, gpointer user_data)
{
    if (load_event == WEBKIT_LOAD_FINISHED) {
        g_signal_handlers_disconnect_by_func(web_view, spare_page_load_changed, user_data);
        send_ready();
    }
}

static gboolean first_spare_timed_out(gpointer user_data)
{
    send_ready();
    return G_SOURCE_REMOVE;
}

static gboolean create_spare_page(gpointer user_data)
{
    spare_page_timer = 0;
    if (spare_page || !prewarm_enabled)
        return G_SOURCE_REMOVE;
    spare_page = create_page(800, 600, 1);
    /* hidden, it draws no frame and holds no compositing buffers until it is used */
    wpe_view_set_visible(spare_page->view, FALSE);
    if (!ready_sent)
        g_signal_connect(spare_page->web_view, "load-changed", G_CALLBACK(spare_page_load_changed), NULL);
    g_autoptr(GBytes) empty_document = g_bytes_new_static("<!doctype html>", 15);
    webkit_web_view_load_bytes(spare_page->web_view, empty_document, "text/html", "UTF-8", ARTIFACT_URL);
    TRACE("spare page started");
    return G_SOURCE_REMOVE;
}

/* after the page that used the last spare has loaded and drawn, so the two do not compete */
static void schedule_spare_page(void)
{
    if (prewarm_enabled && !spare_page && !spare_page_timer)
        spare_page_timer = g_timeout_add(SPARE_PAGE_DELAY_MS, create_spare_page, NULL);
}

static void open_page(gint64 request_id, JsonObject *command, GBytes *html)
{
    static gint64 next_page_id = 1;
    int width = (int)json_object_get_int_member_with_default(command, "width", 800);
    int height = (int)json_object_get_int_member_with_default(command, "height", 600);
    double scale = json_object_get_double_member_with_default(command, "scale", 1);
    const char *color_scheme = json_object_get_string_member_with_default(command, "colorScheme", "light");

    wpe_settings_set_boolean(wpe_display_get_settings(capture_display), WPE_SETTING_DARK_MODE, g_strcmp0(color_scheme, "dark") == 0, WPE_SETTINGS_SOURCE_APPLICATION, NULL);

    Page *page = g_steal_pointer(&spare_page);

    if (page) {
        WPEToplevel *toplevel = wpe_view_get_toplevel(page->view);
        wpe_toplevel_scale_changed(toplevel, scale);
        wpe_toplevel_resize(toplevel, width, height);
        wpe_view_set_visible(page->view, TRUE);
        wpe_view_focus_in(page->view);
        TRACE("open uses the spare page");
        g_signal_handlers_disconnect_by_func(page->web_view, spare_page_load_changed, NULL);
    } else
        page = create_page(width, height, scale);

    page->id = next_page_id++;
    page->open_request_id = request_id;
    g_signal_connect(page->web_view, "load-changed", G_CALLBACK(page_load_changed), page);
    g_signal_connect(page->web_view, "load-failed", G_CALLBACK(page_load_failed), page);
    g_hash_table_insert(pages_by_id, &page->id, page);
    page->load_timeout = g_timeout_add(LOAD_TIMEOUT_MS, page_load_timed_out, page);
    webkit_web_view_load_bytes(page->web_view, html, "text/html", "UTF-8", ARTIFACT_URL);
    /* the next page's web process starts while this one loads */
    schedule_spare_page();
}

/* ------------------------------------------------------------------------ */
/* input                                                                    */

typedef struct { const char *key; guint keyval; } NamedKey;

static const NamedKey NAMED_KEYS[] = {
    { "Enter", WPE_KEY_Return }, { "Tab", WPE_KEY_Tab }, { "Backspace", WPE_KEY_BackSpace },
    { "Escape", WPE_KEY_Escape }, { "Delete", WPE_KEY_Delete }, { "Insert", WPE_KEY_Insert },
    { "Home", WPE_KEY_Home }, { "End", WPE_KEY_End }, { "PageUp", WPE_KEY_Page_Up }, { "PageDown", WPE_KEY_Page_Down },
    { "ArrowLeft", WPE_KEY_Left }, { "ArrowRight", WPE_KEY_Right }, { "ArrowUp", WPE_KEY_Up }, { "ArrowDown", WPE_KEY_Down },
    { "Shift", WPE_KEY_Shift_L }, { "Control", WPE_KEY_Control_L }, { "Alt", WPE_KEY_Alt_L }, { "Meta", WPE_KEY_Meta_L },
    { "CapsLock", WPE_KEY_Caps_Lock }, { " ", WPE_KEY_space },
    { "F1", WPE_KEY_F1 }, { "F2", WPE_KEY_F2 }, { "F3", WPE_KEY_F3 }, { "F4", WPE_KEY_F4 }, { "F5", WPE_KEY_F5 }, { "F6", WPE_KEY_F6 },
    { "F7", WPE_KEY_F7 }, { "F8", WPE_KEY_F8 }, { "F9", WPE_KEY_F9 }, { "F10", WPE_KEY_F10 }, { "F11", WPE_KEY_F11 }, { "F12", WPE_KEY_F12 },
};

static guint keyval_for_dom_key(const char *key, WPEModifiers modifiers)
{
    for (gsize index = 0; index < G_N_ELEMENTS(NAMED_KEYS); index++) {
        /* Shift+Tab stays Tab with Shift: WebKit names ISO_Left_Tab "Unidentified" */
        if (strcmp(NAMED_KEYS[index].key, key) == 0)
            return NAMED_KEYS[index].keyval;
    }
    if (g_utf8_strlen(key, -1) == 1)
        return wpe_unicode_to_keyval(g_utf8_get_char(key));
    return 0;
}

static guint keycode_for_keyval(guint keyval)
{
    WPEKeymap *keymap = wpe_display_get_keymap(capture_display);
    g_autofree WPEKeymapEntry *entries = NULL;
    guint n_entries = 0;
    if (keymap && wpe_keymap_get_entries_for_keyval(keymap, keyval, &entries, &n_entries) && n_entries)
        return entries[0].keycode;
    return 0;
}

static WPEModifiers parse_modifiers(JsonObject *input)
{
    WPEModifiers modifiers = 0;
    JsonObject *flags = json_object_has_member(input, "modifiers") ? json_object_get_object_member(input, "modifiers") : NULL;
    if (!flags)
        return modifiers;
    if (json_object_get_boolean_member_with_default(flags, "shift", FALSE)) modifiers |= WPE_MODIFIER_KEYBOARD_SHIFT;
    if (json_object_get_boolean_member_with_default(flags, "control", FALSE)) modifiers |= WPE_MODIFIER_KEYBOARD_CONTROL;
    if (json_object_get_boolean_member_with_default(flags, "alt", FALSE)) modifiers |= WPE_MODIFIER_KEYBOARD_ALT;
    if (json_object_get_boolean_member_with_default(flags, "meta", FALSE)) modifiers |= WPE_MODIFIER_KEYBOARD_META;
    return modifiers;
}

static guint button_number(const char *button)
{
    if (g_strcmp0(button, "middle") == 0) return 2;
    if (g_strcmp0(button, "right") == 0) return 3;
    return 1;
}

static WPEModifiers pressed_modifiers(Page *page)
{
    WPEModifiers modifiers = 0;
    if (page->pressed_buttons & 1) modifiers |= WPE_MODIFIER_POINTER_BUTTON1;
    if (page->pressed_buttons & 2) modifiers |= WPE_MODIFIER_POINTER_BUTTON2;
    if (page->pressed_buttons & 4) modifiers |= WPE_MODIFIER_POINTER_BUTTON3;
    return modifiers;
}

static guint32 event_time(void) { return (guint32)(g_get_monotonic_time() / 1000); }

static void dispatch_event(Page *page, WPEEvent *event)
{
    if (!event)
        return;
    wpe_view_event(page->view, event);
    wpe_event_unref(event);
}

/* A native <select> popup has no surface here: drive it from the keyboard. */
static gboolean option_menu_key(Page *page, guint keyval)
{
    WebKitOptionMenu *menu = page->option_menu;
    if (!menu)
        return FALSE;
    int count = (int)webkit_option_menu_get_n_items(menu);
    if (keyval == WPE_KEY_Down || keyval == WPE_KEY_Up) {
        int step = keyval == WPE_KEY_Down ? 1 : -1;
        for (int next = page->option_menu_index + step; next >= 0 && next < count; next += step) {
            WebKitOptionMenuItem *item = webkit_option_menu_get_item(menu, (guint)next);
            if (webkit_option_menu_item_is_enabled(item) && !webkit_option_menu_item_is_group_label(item)) {
                page->option_menu_index = next;
                webkit_option_menu_select_item(menu, (guint)next);
                break;
            }
        }
        return TRUE;
    }
    if (keyval == WPE_KEY_Return || keyval == WPE_KEY_space) {
        WebKitOptionMenu *held = g_object_ref(menu);
        webkit_option_menu_activate_item(held, (guint)page->option_menu_index);
        webkit_option_menu_close(held);
        g_object_unref(held);
        return TRUE;
    }
    if (keyval == WPE_KEY_Escape || keyval == WPE_KEY_Tab) {
        WebKitOptionMenu *held = g_object_ref(menu);
        webkit_option_menu_close(held);
        g_object_unref(held);
        return keyval == WPE_KEY_Escape;
    }
    return TRUE;
}

static const char *dispatch_input(Page *page, JsonObject *input)
{
    const char *type = json_object_get_string_member_with_default(input, "type", "");
    JsonObject *point = json_object_has_member(input, "point") ? json_object_get_object_member(input, "point") : NULL;
    double x = point ? json_object_get_double_member_with_default(point, "x", 0) : 0;
    double y = point ? json_object_get_double_member_with_default(point, "y", 0) : 0;

    if (strcmp(type, "pointer-move") == 0) {
        dispatch_event(page, wpe_event_pointer_move_new(WPE_EVENT_POINTER_MOVE, page->view, WPE_INPUT_SOURCE_MOUSE, event_time(), pressed_modifiers(page), x, y, 0, 0));
    } else if (strcmp(type, "pointer-down") == 0 || strcmp(type, "pointer-up") == 0) {
        gboolean down = strcmp(type, "pointer-down") == 0;
        guint button = button_number(json_object_get_string_member_with_default(input, "button", "left"));
        guint32 time = event_time();
        dispatch_event(page, wpe_event_pointer_move_new(WPE_EVENT_POINTER_MOVE, page->view, WPE_INPUT_SOURCE_MOUSE, time, pressed_modifiers(page), x, y, 0, 0));
        guint press_count = down ? wpe_view_compute_press_count(page->view, x, y, button, time) : 0;
        if (down)
            page->pressed_buttons |= 1u << (button - 1);
        else
            page->pressed_buttons &= ~(1u << (button - 1));
        dispatch_event(page, wpe_event_pointer_button_new(down ? WPE_EVENT_POINTER_DOWN : WPE_EVENT_POINTER_UP, page->view, WPE_INPUT_SOURCE_MOUSE, time, pressed_modifiers(page), button, x, y, press_count));
        page->discrete_inputs_queued++;
    } else if (strcmp(type, "wheel") == 0) {
        double delta_x = json_object_get_double_member_with_default(input, "deltaX", 0);
        double delta_y = json_object_get_double_member_with_default(input, "deltaY", 0);
        dispatch_event(page, wpe_event_pointer_move_new(WPE_EVENT_POINTER_MOVE, page->view, WPE_INPUT_SOURCE_MOUSE, event_time(), pressed_modifiers(page), x, y, 0, 0));
        /*
         * DOM wheel deltas grow downward and are in CSS pixels; WPE precise
         * deltas grow upward and WebKit scales mouse ones by 2.5
         */
        dispatch_event(page, wpe_event_scroll_new(page->view, WPE_INPUT_SOURCE_MOUSE, event_time(), pressed_modifiers(page), -delta_x / WPE_MOUSE_SCROLL_MULTIPLIER, -delta_y / WPE_MOUSE_SCROLL_MULTIPLIER, TRUE, FALSE, x, y));
    } else if (strcmp(type, "key-down") == 0 || strcmp(type, "key-up") == 0) {
        gboolean down = strcmp(type, "key-down") == 0;
        const char *key = json_object_get_string_member_with_default(input, "key", "");
        WPEModifiers modifiers = parse_modifiers(input);
        guint keyval = keyval_for_dom_key(key, modifiers);
        if (!keyval)
            return "unknown key";
        if (page->option_menu) {
            if (down && option_menu_key(page, keyval))
                return NULL;
            if (!down)
                return NULL;
        }
        dispatch_event(page, wpe_event_keyboard_new(down ? WPE_EVENT_KEYBOARD_KEY_DOWN : WPE_EVENT_KEYBOARD_KEY_UP, page->view, WPE_INPUT_SOURCE_KEYBOARD, event_time(), modifiers, keycode_for_keyval(keyval), keyval));
        page->discrete_inputs_queued++;
    } else if (strcmp(type, "text") == 0) {
        const char *text = json_object_get_string_member_with_default(input, "text", "");
        g_signal_emit_by_name(page->input_method, "committed", text);
    } else if (strcmp(type, "focus") == 0) {
        if (json_object_get_boolean_member_with_default(input, "focused", TRUE))
            wpe_view_focus_in(page->view);
        else
            wpe_view_focus_out(page->view);
    } else
        return "unknown input type";
    return NULL;
}

/* ------------------------------------------------------------------------ */
/* DOM bridge calls                                                         */

typedef struct { gint64 request_id; } CallContext;

static void call_finished(GObject *source, GAsyncResult *result, gpointer user_data)
{
    CallContext *context = user_data;
    GError *error = NULL;
    JSCValue *value = webkit_web_view_call_async_javascript_function_finish(WEBKIT_WEB_VIEW(source), result, &error);
    if (!value) {
        reply_error(context->request_id, error ? error->message : "call failed");
        g_clear_error(&error);
    } else {
        g_autoptr(JsonBuilder) builder = begin_reply(context->request_id, TRUE);
        json_builder_set_member_name(builder, "result");
        if (jsc_value_is_undefined(value) || jsc_value_is_null(value))
            json_builder_add_string_value(builder, "null");
        else {
            g_autofree char *json = jsc_value_to_json(value, 0);
            json_builder_add_string_value(builder, json ? json : "null");
        }
        send_message(builder, NULL, 0);
        g_object_unref(value);
    }
    g_free(context);
}

/* ------------------------------------------------------------------------ */
/* commands                                                                 */

static Page *find_page(JsonObject *command)
{
    gint64 page_id = json_object_get_int_member_with_default(command, "page", 0);
    return g_hash_table_lookup(pages_by_id, &page_id);
}

static void handle_command(JsonObject *command, GBytes *payload)
{
    gint64 request_id = json_object_get_int_member_with_default(command, "id", 0);
    const char *operation = json_object_get_string_member_with_default(command, "op", "");

    TRACE("command %s", operation);
    if (strcmp(operation, "open") == 0) {
        if (!payload) {
            reply_error(request_id, "open needs the artifact bytes");
            return;
        }
        open_page(request_id, command, payload);
        return;
    }
    if (strcmp(operation, "quit") == 0) {
        reply_ok(request_id);
        g_main_loop_quit(main_loop);
        return;
    }
    if (strcmp(operation, "stats") == 0) {
        g_autoptr(JsonBuilder) builder = begin_reply(request_id, TRUE);
        json_builder_set_member_name(builder, "pages");
        json_builder_add_int_value(builder, g_hash_table_size(pages_by_id));
        send_message(builder, NULL, 0);
        return;
    }

    Page *page = find_page(command);
    if (!page || page->closed) {
        reply_error(request_id, "no such page");
        return;
    }

    if (strcmp(operation, "capture") == 0) {
        PendingCapture *capture = g_new0(PendingCapture, 1);
        capture->request_id = request_id;
        capture->raw = g_strcmp0(json_object_get_string_member_with_default(command, "format", "png"), "raw") == 0;
        capture->frame_at_request = page->frame_sequence;
        gboolean wait_for_frame = json_object_get_boolean_member_with_default(command, "waitForFrame", TRUE);
        if (!page->frame) {
            /* the first frame answers it */
            capture->quiet_timeout = g_timeout_add(LOAD_TIMEOUT_MS, capture_quiet_elapsed, capture);
            g_ptr_array_add(page->pending_captures, capture);
        } else if (wait_for_frame) {
            capture->quiet_timeout = g_timeout_add(capture_quiet_ms, capture_quiet_elapsed, capture);
            g_ptr_array_add(page->pending_captures, capture);
        } else
            page_finish_capture(page, capture);
    } else if (strcmp(operation, "input") == 0) {
        JsonObject *input = json_object_get_object_member(command, "input");
        const char *error = input ? dispatch_input(page, input) : "input missing";
        if (error)
            reply_error(request_id, error);
        else {
            g_autoptr(JsonBuilder) builder = begin_reply(request_id, TRUE);
            json_builder_set_member_name(builder, "discreteInputsQueued");
            json_builder_add_int_value(builder, (gint64)page->discrete_inputs_queued);
            send_message(builder, NULL, 0);
        }
    } else if (strcmp(operation, "call") == 0) {
        const char *body = json_object_get_string_member_with_default(command, "body", "");
        CallContext *context = g_new0(CallContext, 1);
        context->request_id = request_id;
        webkit_web_view_call_async_javascript_function(page->web_view, body, -1, NULL, DOM_BRIDGE_WORLD, ARTIFACT_URL, NULL, call_finished, context);
    } else if (strcmp(operation, "resize") == 0) {
        WPEToplevel *toplevel = wpe_view_get_toplevel(page->view);
        wpe_toplevel_scale_changed(toplevel, json_object_get_double_member_with_default(command, "scale", wpe_view_get_scale(page->view)));
        wpe_toplevel_resize(toplevel, (int)json_object_get_int_member(command, "width"), (int)json_object_get_int_member(command, "height"));
        reply_ok(request_id);
    } else if (strcmp(operation, "close") == 0) {
        g_hash_table_remove(pages_by_id, &page->id);
        reply_ok(request_id);
    } else
        reply_error(request_id, "unknown op");
}

/* ------------------------------------------------------------------------ */
/* stdin framing                                                            */

static JsonObject *waiting_command;
static gsize waiting_bytes;

static void process_input_buffer(void)
{
    for (;;) {
        if (waiting_command) {
            if (input_buffer->len < waiting_bytes)
                return;
            GBytes *payload = g_bytes_new(input_buffer->str, waiting_bytes);
            g_string_erase(input_buffer, 0, (gssize)waiting_bytes);
            JsonObject *command = waiting_command;
            waiting_command = NULL;
            handle_command(command, payload);
            g_bytes_unref(payload);
            json_object_unref(command);
            continue;
        }
        char *newline = memchr(input_buffer->str, '\n', input_buffer->len);
        if (!newline)
            return;
        gsize line_length = (gsize)(newline - input_buffer->str);
        g_autofree char *line = g_strndup(input_buffer->str, line_length);
        g_string_erase(input_buffer, 0, (gssize)line_length + 1);
        if (!line_length)
            continue;
        g_autoptr(JsonParser) parser = json_parser_new();
        if (!json_parser_load_from_data(parser, line, (gssize)line_length, NULL) || !JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))) {
            reply_error(0, "malformed command");
            continue;
        }
        JsonObject *command = json_object_ref(json_node_get_object(json_parser_get_root(parser)));
        gint64 bytes = json_object_get_int_member_with_default(command, "bytes", 0);
        if (bytes > 0) {
            waiting_command = command;
            waiting_bytes = (gsize)bytes;
            continue;
        }
        handle_command(command, NULL);
        json_object_unref(command);
    }
}

static gboolean stdin_ready(GIOChannel *channel, GIOCondition condition, gpointer user_data)
{
    char chunk[65536];
    ssize_t count = read(STDIN_FILENO, chunk, sizeof chunk);
    if (count < 0 && (errno == EINTR || errno == EAGAIN))
        return G_SOURCE_CONTINUE;
    if (count <= 0) {
        /* the parent closed its end: shut down with it */
        g_main_loop_quit(main_loop);
        return G_SOURCE_REMOVE;
    }
    g_string_append_len(input_buffer, chunk, count);
    process_input_buffer();
    return G_SOURCE_CONTINUE;
}

/* ------------------------------------------------------------------------ */
/* network filter                                                           */

static const char NETWORK_FILTER_RULES[] =
    "[{\"trigger\":{\"url-filter\":\".*\"},\"action\":{\"type\":\"block\"}},"
    "{\"trigger\":{\"url-filter\":\"^https://artifact\\\\.cueloop\\\\.invalid/$\"},\"action\":{\"type\":\"ignore-previous-rules\"}},"
    "{\"trigger\":{\"url-filter\":\"^data:\"},\"action\":{\"type\":\"ignore-previous-rules\"}},"
    "{\"trigger\":{\"url-filter\":\"^blob:\"},\"action\":{\"type\":\"ignore-previous-rules\"}},"
    "{\"trigger\":{\"url-filter\":\"^about:\"},\"action\":{\"type\":\"ignore-previous-rules\"}}]";

static void network_filter_saved(GObject *source, GAsyncResult *result, gpointer user_data)
{
    GError *error = NULL;
    network_filter = webkit_user_content_filter_store_save_finish(WEBKIT_USER_CONTENT_FILTER_STORE(source), result, &error);
    if (!network_filter) {
        g_printerr("cueloop-wpe-helper: network filter failed: %s\n", error ? error->message : "?");
        g_clear_error(&error);
        exit(3);
    }
    g_main_loop_quit(main_loop);
}

static void compile_network_filter(const char *store_directory)
{
    WebKitUserContentFilterStore *store = webkit_user_content_filter_store_new(store_directory);
    GBytes *rules = g_bytes_new_static(NETWORK_FILTER_RULES, sizeof NETWORK_FILTER_RULES - 1);
    webkit_user_content_filter_store_save(store, "cueloop-deny-network", rules, NULL, network_filter_saved, NULL);
    g_main_loop_run(main_loop);
    g_bytes_unref(rules);
    g_object_unref(store);
}

/* ------------------------------------------------------------------------ */

static void page_value_free(gpointer value) { page_destroy(value); }

int main(int argc, char **argv)
{
    prctl(PR_SET_PDEATHSIG, SIGTERM);
    trace_enabled = g_getenv("CUELOOP_WPE_TRACE") != NULL;
    if (g_getenv("CUELOOP_WPE_PNG_FILTERS"))
        png_filters = atoi(g_getenv("CUELOOP_WPE_PNG_FILTERS"));
    if (g_getenv("CUELOOP_WPE_PNG_LEVEL"))
        png_compression_level = CLAMP(atoi(g_getenv("CUELOOP_WPE_PNG_LEVEL")), 0, 9);
    if (g_getenv("CUELOOP_WPE_CAPTURE_QUIET_MS"))
        capture_quiet_ms = (guint)atoi(g_getenv("CUELOOP_WPE_CAPTURE_QUIET_MS"));
    signal(SIGPIPE, SIG_IGN);

    const char *state_directory = g_getenv("CUELOOP_WPE_STATE_DIR");
    g_autofree char *private_directory = state_directory ? g_strdup(state_directory) : g_dir_make_tmp("cueloop-wpe-XXXXXX", NULL);

    main_loop = g_main_loop_new(NULL, FALSE);
    capture_display = g_object_new(CUELOOP_TYPE_CAPTURE_DISPLAY, NULL);
    GError *error = NULL;
    if (!wpe_display_connect(capture_display, &error)) {
        g_printerr("cueloop-wpe-helper: display failed: %s\n", error->message);
        return 2;
    }
    WPESettings *display_settings = wpe_display_get_settings(capture_display);
    wpe_settings_set_boolean(display_settings, WPE_SETTING_CREATE_VIEWS_WITH_A_TOPLEVEL, TRUE, WPE_SETTINGS_SOURCE_APPLICATION, NULL);
    /* overlay scrollbars run a fade timer that keeps a scrollable page producing frames while idle */
    wpe_settings_set_boolean(display_settings, WPE_SETTING_OVERLAY_SCROLLBARS, FALSE, WPE_SETTINGS_SOURCE_APPLICATION, NULL);

    web_context = webkit_web_context_new();
    webkit_web_context_set_cache_model(web_context, WEBKIT_CACHE_MODEL_DOCUMENT_VIEWER);

    g_autofree char *filter_directory = g_build_filename(private_directory, "filters", NULL);
    compile_network_filter(filter_directory);

    pages_by_id = g_hash_table_new_full(g_int64_hash, g_int64_equal, NULL, page_value_free);
    input_buffer = g_string_new(NULL);


    if (g_strcmp0(g_getenv("CUELOOP_WPE_PREWARM"), "0") == 0)
        prewarm_enabled = FALSE;
    if (prewarm_enabled) {
        create_spare_page(NULL);
        g_timeout_add(FIRST_SPARE_READY_TIMEOUT_MS, first_spare_timed_out, NULL);
    } else
        send_ready();

    GIOChannel *channel = g_io_channel_unix_new(STDIN_FILENO);
    g_io_add_watch(channel, G_IO_IN | G_IO_HUP | G_IO_ERR, stdin_ready, NULL);
    g_main_loop_run(main_loop);

    g_hash_table_destroy(pages_by_id);
    if (spare_page_timer)
        g_source_remove(spare_page_timer);
    g_clear_pointer(&spare_page, page_destroy);
    g_clear_object(&web_context);
    g_clear_object(&capture_display);
    if (!state_directory) {
        g_autofree char *command = g_strdup_printf("rm -rf '%s'", private_directory);
        (void)!system(command);
    }
    return 0;
}
