import SwiftUI

@main
struct CueloopApp: App {
    @StateObject private var workspace = Workspace()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            Group {
                if workspace.member == nil { ConnectView() }
                else { LibraryView() }
            }
            .environmentObject(workspace)
            .tint(Color.indigo)
            .task { await workspace.resume() }
            .onChange(of: phase) { _, next in
                if next == .active { Task { await workspace.resume() } }
            }
        }
    }
}

private struct Brand: View {
    var body: some View {
        Image(systemName: "circle.hexagongrid.fill")
            .font(.system(size: 38, weight: .medium))
            .foregroundStyle(.indigo)
            .accessibilityHidden(true)
    }
}

private struct ConnectView: View {
    @EnvironmentObject private var workspace: Workspace
    @State private var invitation = false
    @State private var address = ""
    @State private var secret = ""
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Brand()
                Text("Cueloop").font(.largeTitle.bold())
                Text("Open your workspace").font(.title2.weight(.medium))
                if workspace.canReconnect {
                    Text(workspace.address).foregroundStyle(.secondary)
                    Button("Reconnect") { Task { await workspace.resume() } }.buttonStyle(.borderedProminent)
                    Button("Forget workspace", role: .destructive) { workspace.signOut() }
                } else {
                    Picker("Connect with", selection: $invitation) {
                        Text("Access key").tag(false)
                        Text("Invitation").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: invitation) { _, _ in secret = "" }
                    if !invitation {
                        TextField("https://workspace.example.com", text: $address)
                            .accessibilityIdentifier("workspace-address").textContentType(.URL).keyboardType(.URL)
                            .padding().background(.background, in: RoundedRectangle(cornerRadius: 16))
                    }
                    SecureField(invitation ? "Invitation link" : "Workspace key", text: $secret)
                        .accessibilityIdentifier("workspace-secret")
                        .padding().background(.background, in: RoundedRectangle(cornerRadius: 16))
                    Button {
                        let key = secret.trimmingCharacters(in: .whitespacesAndNewlines)
                        Task {
                            if invitation { await workspace.useInvitation(key) }
                            else { await workspace.connect(Login(address: address.trimmingCharacters(in: .whitespacesAndNewlines), token: key)) }
                        }
                    } label: {
                        Text("Connect").fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 7)
                    }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                    .disabled(secret.isEmpty || (!invitation && address.isEmpty))
                    Text(invitation ? "Paste the private link from the workspace owner." :
                        "Use your host’s HTTPS address. Your key is stored in Keychain on this device.")
                        .foregroundStyle(.secondary).font(.footnote)
                }
                if workspace.connecting { ProgressView("Connecting…") }
                if let message = workspace.notice { Text(message).foregroundStyle(.red).font(.callout) }
            }
            .disabled(workspace.connecting)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .frame(maxWidth: 430).padding(26).padding(.top, 56)
        }
        .frame(maxWidth: .infinity)
        .background(Color(uiColor: .systemGroupedBackground))
    }
}

private struct LibraryView: View {
    @EnvironmentObject private var workspace: Workspace
    @State private var search = ""
    @State private var confirmSignOut = false

    var body: some View {
        NavigationStack(path: $workspace.path) {
            List {
                if workspace.owner {
                    Button { Task { await workspace.create() } } label: {
                        Label("New chat", systemImage: "square.and.pencil").fontWeight(.semibold).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }.accessibilityIdentifier("create-chat")
                }
                ForEach(["session", "artifact", "board"], id: \.self) { kind in
                    let items = workspace.actors.values.filter {
                        $0.kind == kind && (search.isEmpty || $0.title.localizedCaseInsensitiveContains(search))
                    }.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
                    if !items.isEmpty {
                        Section(kind == "session" ? "Chats" : kind == "artifact" ? "Apps" : "Boards") {
                            ForEach(items) { item in
                                NavigationLink(value: item.id) {
                                    Label(item.title, systemImage: item.symbol).lineLimit(2)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Cueloop")
            .searchable(text: $search, prompt: "Search your workspace")
            .overlay {
                if workspace.actors.isEmpty && !workspace.owner {
                    ContentUnavailableView("Nothing shared", systemImage: "person.2")
                }
            }
            .toolbar {
                Menu {
                    Text(workspace.address)
                    Button("Sign out", role: .destructive) { confirmSignOut = true }
                } label: { Label("Workspace", systemImage: "person.crop.circle") }
            }
            .confirmationDialog("Remove this workspace from your device?", isPresented: $confirmSignOut) {
                Button("Sign out", role: .destructive) { workspace.signOut() }
            }
            .navigationDestination(for: String.self) { identifier in
                Destination(identifier: identifier).id(identifier)
            }
        }
        .alert("Cueloop", isPresented: Binding(get: { workspace.notice != nil }, set: { if !$0 { workspace.notice = nil } })) {
            Button("OK") { workspace.notice = nil }
        } message: { Text(workspace.notice ?? "") }
    }
}

private struct Destination: View {
    @EnvironmentObject private var workspace: Workspace
    let identifier: String

    var body: some View {
        if let item = workspace.actors[identifier] {
            DetailView(item: item)
        } else {
            ProgressView("Opening…")
        }
    }
}

private struct DetailView: View {
    @EnvironmentObject private var workspace: Workspace
    let item: Snapshot
    @State private var boardName = ""
    @State private var creating = false
    @State private var source = false
    @State private var expanded = false
    @State private var reviewing = false

    var body: some View {
        VStack(spacing: 0) {
            if item.kind == "board" {
                BoardView(item: item)
            } else if item.kind == "session" {
                Transcript(item: item)
            } else if item.state.mediaType == "text/html", let content = item.state.content {
                ZStack {
                    AppPreview(html: content).id(item.revision).opacity(source ? 0 : 1)
                        .allowsHitTesting(!source).accessibilityHidden(source)
                    if source {
                        ScrollView { Text(content).font(.system(.caption, design: .monospaced)).textSelection(.enabled).padding() }
                    }
                }
                if expanded {
                    AppConversation(item: item).frame(maxHeight: 210)
                }
            } else {
                ScrollView { Text(item.state.content ?? "").padding().textSelection(.enabled) }
            }
        }
        .navigationTitle(item.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if item.kind == "session", workspace.owner {
                Button { creating = true } label: { Label("New board", systemImage: "rectangle.stack.badge.plus") }
            }
            if item.kind == "artifact", item.state.mediaType == "text/html" {
                Button(source ? "Preview" : "Source") { source.toggle() }
            }
            if workspace.owner && !workspace.approvals.isEmpty {
                Button("Review request") { reviewing = true }
            }
        }
        .sheet(isPresented: $reviewing) {
            NavigationStack {
                List(workspace.approvals) { request in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(request.directory).font(.caption)
                        Text(request.command).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                        HStack {
                            Button("Deny", role: .destructive) { Task { await workspace.decide(request, allow: false) } }
                            Spacer()
                            Button("Allow once") { Task { await workspace.decide(request, allow: true) } }
                        }.buttonStyle(.bordered)
                    }
                }.navigationTitle("Shell requests")
                .toolbar { Button("Done") { reviewing = false } }
            }
        }
        .alert("New board", isPresented: $creating) {
            TextField("Board title", text: $boardName)
            Button("Create") {
                let title = boardName
                boardName = ""
                Task { await workspace.create(boardIn: item.id, title: title) }
            }.disabled(boardName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Cancel", role: .cancel) {}
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if item.kind == "session" && workspace.allows("edit", on: item.id) ||
                item.kind == "artifact" && item.state.mediaType == "text/html" && workspace.owner && workspace.agent {
                Composer(item: item, expanded: $expanded)
            }
        }
    }
}

private struct Transcript: View {
    @EnvironmentObject private var workspace: Workspace
    let item: Snapshot
    var body: some View {
        let messages = item.state.messages ?? []
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    ForEach(messages) { message in
                        if let identifier = message.attachmentId, let attachment = workspace.actors[identifier] {
                            NavigationLink(value: identifier) {
                                Label(attachment.title, systemImage: attachment.symbol)
                                    .padding().background(.indigo.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
                            }
                        } else if message.author.type == "agent", let html = Revision.document(message.body) {
                            if workspace.owner && workspace.actors["preview-" + message.id] == nil {
                                Button("Open app") {
                                    Task {
                                        do { try await workspace.preview(message.id, html: html, session: item.id) }
                                        catch { workspace.notice = error.localizedDescription }
                                    }
                                }
                            } else if workspace.actors["preview-" + message.id] == nil {
                                DisclosureGroup("HTML source") {
                                    Text(html).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                                }
                            }
                        } else {
                            Bubble(text: message.body, mine: message.author == workspace.member,
                                   author: message.author.type == "agent" ? "Agent" : "Team")
                        }
                    }
                    Color.clear.frame(height: 1).id("end")
                }.frame(maxWidth: 700).padding()
            }
            .scrollDismissesKeyboard(.interactively)
            .overlay {
                if messages.isEmpty {
                    VStack(spacing: 16) {
                        Brand()
                        Text(workspace.agent && workspace.allows("prompt", on: item.id) ? "What shall we build?" : "Start a conversation")
                            .font(.title2.bold())
                    }
                }
            }
            .onChange(of: messages.last?.id, initial: true) { _, _ in reader.scrollTo("end") }
        }
    }
}

private struct Bubble: View {
    let text: String
    let mine: Bool
    let author: String
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            if !mine { Text(author).font(.caption.bold()).foregroundStyle(.secondary) }
            Text(text).textSelection(.enabled)
        }
        .padding(mine ? 12 : 0)
        .background(mine ? Color(uiColor: .secondarySystemBackground) : .clear, in: RoundedRectangle(cornerRadius: 18))
        .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }
}

private struct AppConversation: View {
    @EnvironmentObject private var workspace: Workspace
    let item: Snapshot
    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                Text("App chat · Version \(item.revision)").font(.caption).foregroundStyle(.secondary)
                ForEach(workspace.turns[item.id] ?? []) { turn in
                    Bubble(text: turn.question, mine: true, author: "")
                    if !turn.response.isEmpty { Bubble(text: turn.response, mine: false, author: "Agent") }
                }
            }.padding()
        }.defaultScrollAnchor(.bottom)
    }
}

private struct Composer: View {
    @EnvironmentObject private var workspace: Workspace
    let item: Snapshot
    @Binding var expanded: Bool
    private var isApp: Bool { item.kind == "artifact" }
    private var available: Bool { workspace.agent && workspace.allows("prompt", on: item.id) }
    private var targetsAgent: Bool { isApp || (workspace.destinations[item.id] ?? available) }
    private func submit() {
        guard !targetsAgent || available else { return }
        if isApp { expanded = true }
        let recipient = targetsAgent
        Task { await workspace.send(item, toAgent: recipient) }
    }

    private var draft: Binding<String> {
        Binding(get: { workspace.drafts[item.id] ?? "" }, set: {
            workspace.destinations[item.id] = targetsAgent
            workspace.drafts[item.id] = $0
        })
    }

    var body: some View {
        VStack(spacing: 8) {
            if let run = workspace.activity[item.id] {
                HStack {
                    ProgressView()
                    Text(run.generatingApp == true ? "Building app…" : isApp ? "Working…" : (run.output ?? "Thinking…"))
                        .lineLimit(3).font(.callout)
                    Spacer()
                    if workspace.allows("cancel", on: item.id) {
                        Button("Stop") { Task { await workspace.stop(item.id) } }
                    }
                }
            }
            HStack(alignment: .bottom) {
                if isApp {
                    Button { expanded.toggle() } label: {
                        Image(systemName: expanded ? "bubble.left.fill" : "bubble.left").frame(width: 40, height: 44)
                    }.accessibilityLabel("App chat")
                } else if available || targetsAgent {
                    Menu {
                        Button("Agent") { workspace.destinations[item.id] = true }.disabled(!available)
                        Button("Team") { workspace.destinations[item.id] = false }
                    } label: {
                        Text(targetsAgent ? "Agent" : "Team").font(.subheadline.weight(.semibold)).frame(minHeight: 44)
                    }
                }
                TextField(isApp ? "Ask or edit this app…" : targetsAgent ? "Ask anything…" : "Message team…",
                          text: draft)
                    .accessibilityIdentifier("composer")
                    .submitLabel(.send).onSubmit(submit).padding(.vertical, 11)
                    .disabled(workspace.busy.contains(item.id))
                Button(action: submit) {
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)).frame(width: 44, height: 44)
                }
                .accessibilityLabel("Send message")
                .disabled(workspace.busy.contains(item.id) || draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                          (targetsAgent && !available))
            }
            .padding(.leading, 14).padding(.trailing, 4).padding(.vertical, 4)
            .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 24))
        }
        .frame(maxWidth: 720).padding(.horizontal, 12).padding(.vertical, 8)
        .background(.regularMaterial)
    }
}

private struct BoardView: View {
    @EnvironmentObject private var workspace: Workspace
    let item: Snapshot
    @State private var title = ""
    var body: some View {
        let editable = workspace.allows("edit", on: item.id)
        List {
            if editable {
                HStack {
                    TextField("Add a card", text: $title)
                    Button("Add") {
                        let value = title
                        title = ""
                        Task { await workspace.board(item.id, change: "addCard", arguments: ["title": value]) }
                    }.disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            ForEach(["Todo", "Doing", "Done"], id: \.self) { status in
                Section(status) {
                    ForEach((item.state.cards ?? []).filter { $0.status == status }) { card in
                        Menu {
                            ForEach(["Todo", "Doing", "Done"], id: \.self) { next in
                                Button(next) {
                                    Task { await workspace.board(item.id, change: "moveCard", arguments: ["id": card.id, "status": next]) }
                                }
                            }
                        } label: {
                            Label(card.title, systemImage: status == "Done" ? "checkmark.circle.fill" : "circle")
                        }.disabled(!editable)
                    }
                }
            }
        }
    }
}
