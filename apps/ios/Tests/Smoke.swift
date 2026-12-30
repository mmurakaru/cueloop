import Foundation

@main
enum Smoke {
    @MainActor static func main() async throws {
        let login = try JSONDecoder().decode(Login.self, from: FileHandle.standardInput.readDataToEndOfFile())
        let server = WorkspaceSocket()
        defer { server.close() }
        let identity = try await server.open(login)
        precondition(identity.principal.owner)
        let status: Status = try await server.call("workspace.status")
        precondition(status.connected)
        let workspace: [String: String] = try await server.call("workspace.create", ["name": "Mobile", "operationId": UUID().uuidString])
        let chat = try await server.change("actor.create", ["workspaceId": workspace["id"]!, "kind": "session", "initial": ["title": "New chat"]])
        let _: Snapshot = try await server.call("watch", ["actorId": chat.id])
        var delivered = false
        server.changed = { if $0.id == chat.id { delivered = true } }
        let posted = try await server.change("session.send", ["actorId": chat.id, "args": ["body": "Team"]])
        precondition(posted.title == "Team")
        let run: Run = try await server.call("session.prompt", ["actorId": chat.id, "operationId": UUID().uuidString, "text": "Build an app"])
        let result: Run = try await server.call("run.wait", ["actorId": chat.id, "id": run.id])
        guard delivered, let html = Revision.document(result.output ?? "") else { fatalError("Missing update") }
        let app = try await server.change("actor.create", [
            "kind": "artifact", "sessionId": chat.id, "workspaceId": chat.workspaceId,
            "initial": ["title": Revision.title(html), "mediaType": "text/html", "content": html]
        ])
        let edit: Run = try await server.call("actor.prompt", ["actorId": app.id, "operationId": UUID().uuidString, "text": "Make it red"])
        let edited: Run = try await server.call("run.wait", ["actorId": app.id, "id": edit.id])
        guard case .update(let content) = try Revision.apply(edited.output ?? "", to: html) else { fatalError() }
        let published = try await server.change("artifact.publish", [
            "actorId": app.id, "expectedRevision": app.revision, "args": ["content": content]
        ])
        precondition(published.revision == 2 && published.state.content?.contains("red") == true)
        let ambiguous = #"{"edits":[{"find":"a","replace":"b"}]}"#
        precondition((try? Revision.apply(ambiguous, to: "<html>aa</html>")) == nil)
        precondition((try? Login(address: "http://example.com", token: "fake").socketURL()) == nil)
        print("Session, subscription, team message, app generation, targeted edit and publication passed.")
    }
}
