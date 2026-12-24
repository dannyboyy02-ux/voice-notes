import SwiftUI

/// Asks for the password once. It goes straight from here to the sign-in server, never through the web page, and is not kept.
struct ConnectWatch: View {
    @State var email: String
    @State private var password = ""
    @State private var problem: String?
    @State private var busy = false
    @FocusState private var typing: Bool
    let connect: (_ email: String, _ password: String) async throws -> Void
    let done: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Email") {
                        TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().multilineTextAlignment(.trailing)
                    }
                    LabeledContent("Password") {
                        SecureField("Password", text: $password).textContentType(.password).multilineTextAlignment(.trailing).focused($typing).onSubmit(submit)
                    }
                } footer: {
                    if let problem { Text(problem).foregroundStyle(.orange) } else { Text("Lets this iPhone send watch recordings to the web by itself.") }
                }
                Button(busy ? "Connecting…" : "Connect", action: submit).frame(maxWidth: .infinity).disabled(busy || email.isEmpty || password.isEmpty)
            }
            .navigationTitle("Connect Apple Watch")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) } }
            .interactiveDismissDisabled()
        }
        .onAppear { typing = true }
    }

    private func submit() {
        guard !busy, !password.isEmpty else { return }
        busy = true
        Task {
            do {
                try await connect(email.trimmingCharacters(in: .whitespaces), password)
                done()
            } catch {
                problem = error is URLError ? "No connection." : error.localizedDescription
            }
            busy = false
        }
    }
}
