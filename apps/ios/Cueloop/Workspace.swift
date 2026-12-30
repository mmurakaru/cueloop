import Foundation
import Combine

@MainActor final class Workspace: ObservableObject {
    @Published private(set) var member: Member?
    @Published private(set) var agent = false
    @Published private(set) var actors: [String: Snapshot] = [:]
    @Published private(set) var permissions: [String: Set<String>] = [:]
    @Published private(set) var connecting = false
    @Published var path: [String] = []
    @Published var notice: String?
    @Published var drafts: [String: String] = [:]
    @Published var destinations: [String: Bool] = [:]
    @Published var activity: [String: Run] = [:]
    @Published var turns: [String: [Turn]] = [:]
    @Published var approvals: [Approval] = []
    @Published private(set) var busy = Set<String>()
    @Published private(set) var address = ""
    private var connection: WorkspaceSocket?
    private var watched = Set<String>()
    private var login: Login?
    private var reconnect: Task<Void, Never>?
    private var refresh: Task<Void, Never>?
    private var lastPath: [String] = []
    private var attempt = 0
    private struct PendingEdit {
        let snapshot: Snapshot
        let request: Run
    }
    private var pendingEdits: [String: PendingEdit] = [:]

    struct Turn: Identifiable {
        let id: String
        let question: String
        var response: String
    }

    var owner: Bool { member?.owner == true }
    var canReconnect: Bool { login != nil }

    func allows(_ action: String, on actor: String) -> Bool {
        owner || permissions[actor]?.contains(action) == true
    }

    func resume() async {
        guard connection == nil, !connecting else { return }
        if let saved = login ?? Vault.read() {
            login = saved
            address = saved.address
            await connect(saved)
        }
    }

    func connect(_ credential: Login, invite: Bool = false) async {
        guard !connecting, member == nil else { return }
        reconnect?.cancel()
        notice = nil
        connecting = true
        let server = WorkspaceSocket()
        connection = server
        defer { if connection === server || connection == nil { connecting = false } }
        do {
            let identity = try await server.open(credential, invitation: invite)
            guard connection === server else { return }
            let saved = Login(address: credential.address, token: identity.token ?? credential.token)
            try Vault.save(saved)
            login = saved
            address = saved.address
            server.changed = { [weak self] snapshot in self?.accept(snapshot) }
            server.revoked = { [weak self] identifier in self?.remove(identifier) }
            server.disconnected = { [weak self, weak server] in
                guard let self, self.connection === server else { return }
                self.lostConnection()
            }
            try await synchronize(server, principal: identity.principal)
            guard connection === server else { return }
            member = identity.principal
            path = identity.actorId.map { [$0] } ?? lastPath.filter { actors[$0] != nil }
            attempt = 0
            if identity.principal.owner {
                for (identifier, edit) in pendingEdits where actors[identifier] != nil {
                    busy.insert(identifier)
                    Task { await completeEdit(edit, server: server) }
                }
            }
            refresh = Task { [weak self] in
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(8))
                        try await self?.synchronize(server, principal: identity.principal)
                    } catch {
                        if !Task.isCancelled { server.close(notify: true) }
                        return
                    }
                }
            }
        } catch {
            guard connection === server else { return }
            server.close()
            connection = nil
            actors.removeAll()
            watched.removeAll()
            notice = error.localizedDescription
            if login != nil { scheduleReconnect() }
        }
    }

    func useInvitation(_ text: String) async {
        guard var parts = URLComponents(string: text), parts.path == "/join",
              let secret = parts.fragment, !secret.isEmpty else {
            notice = "Paste the complete invitation link."
            return
        }
        parts.fragment = nil
        parts.path = ""
        await connect(Login(address: parts.string ?? "", token: secret), invite: true)
    }

    private func scheduleReconnect() {
        guard attempt < 3 else { return }
        attempt += 1
        let delay = attempt * 2
        reconnect = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            await self?.resume()
        }
    }

    private func lostConnection() {
        if member != nil { lastPath = path }
        refresh?.cancel()
        connection = nil
        member = nil
        path = []
        watched.removeAll()
        actors.removeAll()
        permissions.removeAll()
        busy.removeAll()
        activity.removeAll()
        approvals.removeAll()
        notice = "Connection interrupted. Check recent changes before resending."
        scheduleReconnect()
    }

    func signOut() {
        do { try Vault.remove() } catch { notice = error.localizedDescription; return }
        reconnect?.cancel()
        refresh?.cancel()
        connection?.close()
        connection = nil
        login = nil
        address = ""
        member = nil
        path = []
        lastPath = []
        agent = false
        actors = [:]
        permissions = [:]
        watched = []
        drafts = [:]
        destinations = [:]
        activity = [:]
        busy = []
        turns = [:]
        pendingEdits = [:]
        approvals = []
        notice = nil
        connecting = false
        attempt = 0
    }

    private func accept(_ snapshot: Snapshot) {
        guard (actors[snapshot.id]?.revision ?? -1) <= snapshot.revision else { return }
        actors[snapshot.id] = snapshot
        if let server = connection, let messages = snapshot.state.messages {
            for message in messages {
                guard let identifier = message.attachmentId, !watched.contains(identifier) else { continue }
                Task { try? await watch(identifier, server) }
            }
        }
    }

    private func remove(_ identifier: String) {
        watched.remove(identifier)
        actors[identifier] = nil
        permissions[identifier] = nil
        drafts[identifier] = nil
        turns[identifier] = nil
        pendingEdits[identifier] = nil
        destinations[identifier] = nil
        if let index = path.firstIndex(of: identifier) { path.removeSubrange(index...) }
    }

    private func watch(_ actorIdentifier: String, _ server: WorkspaceSocket) async throws {
        guard server === connection, watched.insert(actorIdentifier).inserted else { return }
        do {
            let snapshot: Snapshot = try await server.call("watch", ["actorId": actorIdentifier])
            if server === connection, watched.contains(actorIdentifier) { accept(snapshot) }
        } catch {
            if server === connection { watched.remove(actorIdentifier) }
            throw error
        }
    }

    private func synchronize(_ server: WorkspaceSocket, principal: Member) async throws {
        let status: Status = try await server.call("workspace.status")
        let list: [Summary] = try await server.call("actor.list")
        guard server === connection else { return }
        agent = status.connected
        for item in list where ["session", "board", "artifact"].contains(item.kind) {
            try await watch(item.id, server)
            if !principal.owner {
                let rights: [String] = try await server.call("permission.current", ["actorId": item.id])
                if server === connection { permissions[item.id] = Set(rights) }
            }
        }
        if principal.owner { try await checkApprovals(server) }
    }

    private func checkApprovals(_ server: WorkspaceSocket) async throws {
        let requests: [Approval] = try await server.call("approval.list")
        if connection === server { approvals = requests }
    }

    func decide(_ approval: Approval, allow: Bool) async {
        guard let server = connection else { return }
        do {
            let _: Bool = try await server.call("approval.decide", ["id": approval.id, "allow": allow])
            try await checkApprovals(server)
        } catch { if server === connection { notice = error.localizedDescription } }
    }

    func create(boardIn parent: String? = nil, title: String = "New chat") async {
        guard let server = connection else { return }
        var request: [String: Any] = ["kind": parent == nil ? "session" : "board", "initial": ["title": title]]
        if let parent {
            guard let session = actors[parent] else { return }
            request["sessionId"] = parent
            request["workspaceId"] = session.workspaceId
        }
        do {
            let actor = try await server.change("actor.create", request)
            try await watch(actor.id, server)
            guard connection === server else { return }
            accept(actor)
            path = (parent.map { [$0] } ?? []) + [actor.id]
        } catch { if connection === server { notice = error.localizedDescription } }
    }

    func board(_ actorIdentifier: String, change: String, arguments: [String: String]) async {
        guard let server = connection else { return }
        do {
            let item = try await server.change("board." + change, ["actorId": actorIdentifier, "args": arguments])
            if server === connection { accept(item) }
        } catch { if connection === server { notice = error.localizedDescription } }
    }

    func stop(_ actor: String) async {
        guard let server = connection, let request = activity[actor] else { return }
        do {
            let _: Run = try await server.call("run.cancel", [
                "id": request.id, "actorId": actor, "operationId": UUID().uuidString
            ])
        } catch { if server === connection { notice = error.localizedDescription } }
    }

    private func wait(_ request: Run, actor: String, server: WorkspaceSocket) async throws -> String {
        var current = request
        while current.active {
            guard server === connection else { throw CancellationError() }
            activity[actor] = current
            if owner { try await checkApprovals(server) }
            try await Task.sleep(for: .milliseconds(400))
            let runs: [Run] = try await server.call("run.list", ["actorId": actor, "compact": true])
            if let next = runs.first(where: { $0.id == request.id }), next.active {
                current = next
            } else {
                current = try await server.call("run.get", ["actorId": actor, "id": request.id])
            }
        }
        guard current.status == "completed", let output = current.output else {
            throw WorkspaceError(current.status == "cancelled" ? "Stopped." : (current.output ?? "Request interrupted."))
        }
        return output
    }

    func send(_ item: Snapshot, toAgent: Bool) async {
        let actorIdentifier = item.id
        let text = (drafts[actorIdentifier] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let server = connection, busy.insert(actorIdentifier).inserted else { return }
        defer {
            if server === connection {
                busy.remove(actorIdentifier)
                activity[actorIdentifier] = nil
            }
        }
        do {
            if !toAgent {
                let updated = try await server.change("session.send", ["actorId": actorIdentifier, "args": ["body": text]])
                guard server === connection else { return }
                accept(updated)
                drafts[actorIdentifier] = nil
                return
            }
            let app = item.kind == "artifact"
            let request: Run = try await server.call(app ? "actor.prompt" : "session.prompt", [
                "actorId": actorIdentifier, "text": text, "operationId": UUID().uuidString
            ])
            guard connection === server else { return }
            drafts[actorIdentifier] = nil
            if app {
                let edit = PendingEdit(snapshot: item, request: request)
                pendingEdits[actorIdentifier] = edit
                turns[actorIdentifier, default: []].append(Turn(id: request.id, question: text, response: ""))
                await completeEdit(edit, server: server)
                return
            }
            let output = try await wait(request, actor: actorIdentifier, server: server)
            if connection === server, owner, let html = Revision.document(output) {
                try await preview(request.id, html: html, session: actorIdentifier)
            }
        } catch {
            guard server === connection else { return }
            notice = error.localizedDescription
        }
    }

    func preview(_ message: String, html: String, session: String) async throws {
        guard let server = connection else { return }
        guard let parent = actors[session] else { return }
        let identifier = "preview-" + message
        let app: Snapshot = try await server.call("actor.create", [
            "operationId": identifier, "actorId": identifier, "sessionId": session, "kind": "artifact",
            "workspaceId": parent.workspaceId, "initial": ["title": Revision.title(html), "mediaType": "text/html", "content": html]
        ])
        guard connection === server else { return }
        // The attachment notification can start a watch before creation returns.
        accept(app)
        try await watch(app.id, server)
        if connection === server, path.last == session { path.append(app.id) }
    }

    private func completeEdit(_ pending: PendingEdit, server: WorkspaceSocket) async {
        let identifier = pending.snapshot.id
        let request = pending.request
        guard server === connection, pendingEdits[identifier]?.request.id == request.id else { return }
        let reply: String
        do {
            let output = try await wait(request, actor: identifier, server: server)
            guard server === connection else { return }
            reply = try await publish(pending, output: output, server: server)
        } catch {
            guard server === connection else { return }
            drafts[identifier] = request.prompt
            notice = error.localizedDescription
            reply = "No changes applied."
        }
        guard server === connection else { return }
        if let index = turns[identifier]?.firstIndex(where: { $0.id == request.id }) {
            turns[identifier]?[index].response = reply
        }
        pendingEdits[identifier] = nil
        activity[identifier] = nil
        busy.remove(identifier)
    }

    private func publish(_ pending: PendingEdit, output: String, server: WorkspaceSocket) async throws -> String {
        let item = pending.snapshot
        switch try Revision.apply(output, to: item.state.content ?? "") {
        case .answer(let answer): return answer
        case .update(let content):
            guard content != item.state.content else { return "No changes needed." }
            // A dropped acknowledgement must replay the original receipt, not publish twice.
            let updated: Snapshot = try await server.call("artifact.publish", [
                "operationId": "edit-" + pending.request.id,
                "actorId": item.id, "expectedRevision": item.revision, "args": ["content": content]
            ])
            if server === connection { accept(updated) }
            return "Updated to version \(updated.revision)."
        }
    }
}
