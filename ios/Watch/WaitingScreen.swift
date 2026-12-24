import SwiftUI

/// Recordings that are still on the watch. Each leaves when the server has it.
struct WaitingScreen: View {
    let model: WatchModel
    @State private var deleting: WaitingRecording?

    var body: some View {
        List(model.waiting) { recording in
            VStack(alignment: .leading, spacing: 2) {
                Text(Self.day(recording.startedAt)).font(.headline)
                Text(recording.words).font(.footnote).foregroundStyle(.secondary)
            }
            .swipeActions {
                Button("Delete", systemImage: "trash", role: .destructive) { deleting = recording }
            }
        }
        .overlay { if model.waiting.isEmpty { Text("Nothing waiting").foregroundStyle(.secondary) } }
        .navigationTitle("Waiting")
        .confirmationDialog("Delete this recording? It has not reached the web.", isPresented: Binding { deleting != nil } set: { if !$0 { deleting = nil } }, titleVisibility: .visible, presenting: deleting) { recording in
            Button("Delete", role: .destructive) { model.delete(recording) }
        }
    }

    private static func day(_ date: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "Today \(time)" }
        if calendar.isDateInYesterday(date) { return "Yesterday \(time)" }
        return "\(date.formatted(.dateTime.month(.abbreviated).day())) \(time)"
    }
}
