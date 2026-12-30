import Foundation

struct WorkspaceError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
    init(_ message: String) { self.message = message }
}

struct Login: Codable {
    let address: String
    let token: String

    func socketURL() throws -> URL {
        guard var parts = URLComponents(string: address), let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/", !token.isEmpty else {
            throw WorkspaceError("Enter a workspace address and an access key.")
        }
        if parts.scheme?.lowercased() == "https" {
            parts.scheme = "wss"
        } else {
            #if DEBUG
            guard parts.scheme == "http", ["127.0.0.1", "localhost"].contains(host) else {
                throw WorkspaceError("Use an HTTPS address.")
            }
            parts.scheme = "ws"
            #else
            throw WorkspaceError("Use an HTTPS address.")
            #endif
        }
        parts.path = "/socket"
        guard let url = parts.url else { throw WorkspaceError("Check the workspace address.") }
        return url
    }
}

struct Member: Decodable, Equatable {
    let id: String
    let type: String
    var owner: Bool { id == "owner" && type == "human" }
}
struct Identity: Decodable { let principal: Member; let token: String?; let actorId: String? }
struct Summary: Decodable { let id: String; let kind: String }
struct Status: Decodable { let connected: Bool }
struct Message: Decodable, Identifiable {
    let id: String
    let author: Member
    let body: String
    let attachmentId: String?
}
struct Card: Decodable, Identifiable {
    let id: String
    let title: String
    let status: String
}
struct Snapshot: Decodable, Identifiable {
    struct State: Decodable {
        let title: String
        let content: String?
        let mediaType: String?
        let messages: [Message]?
        let cards: [Card]?
    }
    let id: String
    let kind: String
    let workspaceId: String
    let revision: Int
    let state: State

    var title: String {
        if state.title == "New chat", let first = state.messages?.first(where: { $0.attachmentId == nil }) {
            return String(first.body.prefix(70))
        }
        return state.title
    }
    var symbol: String {
        switch kind {
        case "board": return "rectangle.split.3x1"
        case "artifact": return "macwindow"
        default: return "bubble.left"
        }
    }
}
struct Run: Decodable, Identifiable {
    let id: String
    let status: String
    let prompt: String
    let output: String?
    let generatingApp: Bool?
    var active: Bool { status == "queued" || status == "executing" }
}
struct Approval: Decodable, Identifiable {
    let id: String
    let runId: String
    let command: String
    let directory: String
}

private final class DirectConnection: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor final class WorkspaceSocket {
    private let session = URLSession(configuration: .ephemeral, delegate: DirectConnection(), delegateQueue: nil)
    private var socket: URLSessionWebSocketTask?
    private var pending: [String: CheckedContinuation<Data, Error>] = [:]
    var changed: ((Snapshot) -> Void)?
    var revoked: ((String) -> Void)?
    var disconnected: (() -> Void)?

    func open(_ login: Login, invitation: Bool = false) async throws -> Identity {
        let task = session.webSocketTask(with: try login.socketURL())
        task.maximumMessageSize = 16 * 1024 * 1024
        socket = task
        task.resume()
        Task { [weak self] in
            do {
                while let current = self?.socket, current === task {
                    let message = try await current.receive()
                    guard self?.socket === current else { return }
                    switch message {
                    case .data(let data): try self?.receive(data)
                    case .string(let text): try self?.receive(Data(text.utf8))
                    @unknown default: break
                    }
                }
            } catch {
                if self?.socket === task { self?.close(notify: true) }
            }
        }
        return try await call("connect", [invitation ? "invite" : "token": login.token])
    }

    func close(notify: Bool = false) {
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        session.invalidateAndCancel()
        let waiting = pending
        pending.removeAll()
        for request in waiting.values { request.resume(throwing: WorkspaceError("Connection interrupted.")) }
        if notify { disconnected?() }
    }

    private struct Envelope: Decodable {
        struct Failure: Decodable { let message: String }
        let id: String?
        let error: Failure?
        let event: String?
        let actorId: String?
        let snapshot: Snapshot?
    }
    private struct Reply<Value: Decodable>: Decodable { let result: Value }

    private func receive(_ data: Data) throws {
        let envelope = try JSONDecoder().decode(Envelope.self, from: data)
        if let identifier = envelope.id, let request = pending.removeValue(forKey: identifier) {
            if let failure = envelope.error { request.resume(throwing: WorkspaceError(failure.message)) }
            else { request.resume(returning: data) }
        } else if let snapshot = envelope.snapshot, envelope.event == "changed" {
            changed?(snapshot)
        } else if let actor = envelope.actorId, envelope.event == "revoked" {
            revoked?(actor)
        }
    }

    func call<Value: Decodable>(_ method: String, _ parameters: [String: Any] = [:]) async throws -> Value {
        guard let task = socket else { throw WorkspaceError("Reconnect to your workspace.") }
        let identifier = UUID().uuidString
        let payload = try JSONSerialization.data(withJSONObject: ["id": identifier, "method": method, "params": parameters])
        let deadline = Task { [weak self] in
            try await Task.sleep(for: .seconds(20))
            if self?.pending[identifier] != nil { self?.close(notify: true) }
        }
        defer { deadline.cancel() }
        let response: Data = try await withCheckedThrowingContinuation { continuation in
            pending[identifier] = continuation
            Task {
                do { try await task.send(.string(String(decoding: payload, as: UTF8.self))) }
                catch { pending.removeValue(forKey: identifier)?.resume(throwing: error) }
            }
        }
        return try JSONDecoder().decode(Reply<Value>.self, from: response).result
    }

    func change(_ method: String, _ parameters: [String: Any]) async throws -> Snapshot {
        var request = parameters
        request["operationId"] = UUID().uuidString
        return try await call(method, request)
    }
}
