import SwiftUI
import WidgetKit

/// The button on the watch face and in the Smart Stack. A press opens the app, which starts recording: the watch lets
/// only an app that is in front open the microphone.
@main
struct RecordButton: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "record", provider: Always()) { _ in
            Face().widgetURL(RecordLink.url).containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Record")
        .description("Starts a recording.")
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline])
    }
}

private struct Face: View {
    @Environment(\.widgetFamily) private var family
    private var microphone: some View { Image(systemName: "mic.fill").widgetAccentable().accessibilityLabel("Record") }

    var body: some View {
        switch family {
        case .accessoryInline: Label("Record", systemImage: "mic.fill")
        case .accessoryCorner: microphone.font(.title2).widgetLabel("Record")
        case .accessoryRectangular:
            HStack(spacing: 10) {
                microphone.font(.title2).accessibilityHidden(true)
                VStack(alignment: .leading) {
                    Text("Record").font(.headline)
                    Text("Voice Notes").foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        default:
            ZStack {
                AccessoryWidgetBackground()
                microphone.font(.title2)
            }
        }
    }
}

/// It always looks the same.
private struct Always: TimelineProvider {
    struct Entry: TimelineEntry { let date = Date.now }

    func placeholder(in context: Context) -> Entry { Entry() }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(Entry()) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry()], policy: .never))
    }
}
