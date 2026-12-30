import Foundation

enum Revision {
    static func document(_ text: String) -> String? {
        let candidate = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"^```html\s*|\s*```$"#, with: "", options: [.regularExpression, .caseInsensitive])
        guard candidate.utf16.count <= 64000,
              candidate.range(of: #"(?is)^(?:<!doctype html[^>]*>\s*)?<html\b[^>]*>.*</html>$"#,
                              options: .regularExpression) != nil else { return nil }
        return candidate
    }

    static func title(_ source: String) -> String {
        guard let range = source.range(of: #"(?i)(?<=<title>)[^<>]{1,160}(?=</title>)"#, options: .regularExpression) else {
            return "Interactive app"
        }
        let value = source[range].trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty || value.utf16.count > 160 ? "Interactive app" : value
    }

    enum Response { case answer(String), update(String) }
    static func apply(_ output: String, to source: String) throws -> Response {
        if let complete = document(output) { return .update(complete) }
        let json = output.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"^```json\s*|\s*```$"#, with: "", options: [.regularExpression, .caseInsensitive])
        let invalid = WorkspaceError("The reply couldn’t be applied safely. Try a smaller change.")
        guard let response = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              response.count == 1 else { throw invalid }
        if let answer = response["answer"] as? String, !answer.isEmpty { return .answer(answer) }
        guard let edits = response["edits"] as? [[String: String]], (1...40).contains(edits.count) else { throw invalid }
        let original = source as NSString
        var ranges: [(NSRange, String)] = []
        for edit in edits {
            guard edit.count == 2, let find = edit["find"], !find.isEmpty, let replacement = edit["replace"] else { throw invalid }
            let range = original.range(of: find, options: .literal)
            guard range.location != NSNotFound else { throw invalid }
            let tail = NSRange(location: range.location + 1, length: original.length - range.location - 1)
            guard original.range(of: find, options: .literal, range: tail).location == NSNotFound else { throw invalid }
            ranges.append((range, replacement))
        }
        let result = NSMutableString(string: source)
        var boundary = original.length
        for (range, replacement) in ranges.sorted(by: { $0.0.location > $1.0.location }) {
            guard NSMaxRange(range) <= boundary else { throw invalid }
            result.replaceCharacters(in: range, with: replacement)
            boundary = range.location
        }
        guard let complete = document(result as String) else { throw invalid }
        return .update(complete)
    }
}
