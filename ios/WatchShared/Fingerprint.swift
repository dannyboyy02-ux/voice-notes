import CryptoKit
import Foundation

enum Fingerprint {
    /// Read a stretch at a time, so an hour of sound never has to fit in the watch's memory.
    static func of(_ file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var hash = SHA256()
        while let data = try handle.read(upToCount: Stretch.size), !data.isEmpty { hash.update(data: data) }
        return hash.finalize().hex
    }
}

private extension SHA256.Digest {
    var hex: String { map { String($0 >> 4, radix: 16) + String($0 & 15, radix: 16) }.joined() }
}
