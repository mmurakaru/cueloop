import Security
import Foundation

enum Vault {
    static private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Bundle.main.bundleIdentifier ?? "dev.cueloop.ios",
         kSecAttrAccount as String: "workspace"]
    }
    static func save(_ login: Login) throws {
        var values: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(login),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var result = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if result == errSecItemNotFound {
            values.merge(query) { _, new in new }
            result = SecItemAdd(values as CFDictionary, nil)
        }
        guard result == errSecSuccess else { throw WorkspaceError("Could not save access to Keychain.") }
    }
    static func read() -> Login? {
        var attributes = query
        attributes[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(attributes as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Login.self, from: data)
    }
    static func remove() throws {
        let result = SecItemDelete(query as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else {
            throw WorkspaceError("Could not remove the key from Keychain.")
        }
    }
}
