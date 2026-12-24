import Foundation

/// Reads the frames of a plain AAC file. Each frame says how long it is, so a file can be measured, and cut without
/// touching the sound.
enum Adts {
    struct Stretch: Equatable {
        var bytes: Range<Int>
        var milliseconds: Int
    }

    /// Stretches of at most `largest` bytes, cut between frames. What is not a frame, such as the end of a file that
    /// was cut off by a crash, is left out of the time and never lost from the bytes.
    static func stretches(of file: Data, largest: Int) -> [Stretch] {
        let rates = [96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350]
        return file.withUnsafeBytes { (b: UnsafeRawBufferPointer) in
            var done: [Stretch] = []
            var from = 0, at = 0, seconds = 0.0
            while at + 7 <= b.count {
                guard b[at] == 0xFF, b[at + 1] & 0xF6 == 0xF0 else { at += 1; continue }
                let length = Int(b[at + 3] & 3) << 11 | Int(b[at + 4]) << 3 | Int(b[at + 5]) >> 5
                let rate = Int(b[at + 2] >> 2 & 15)
                guard length >= 7, rate < rates.count, at + length <= b.count else { at += 1; continue }
                if at + length - from > largest, at > from {
                    done.append(Stretch(bytes: from..<at, milliseconds: Int(seconds * 1000)))
                    (from, seconds) = (at, 0)
                }
                seconds += Double(1024 * (Int(b[at + 6] & 3) + 1)) / Double(rates[rate])
                at += length
            }
            if b.count > from { done.append(Stretch(bytes: from..<b.count, milliseconds: Int(seconds * 1000))) }
            return done
        }
    }
}
