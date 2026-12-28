// Knowledge base for the fictional product "NoteNest".
// It is small enough to fit in the system prompt, so no vector search is needed.
export const FAQ = `
Q: How do I reset my password?
A: On the login page, select "Forgot password" and enter your email. A reset link arrives within 5 minutes and expires after 1 hour.

Q: What plans does NoteNest offer?
A: Free (up to 100 notes, 1 device), Plus ($4/month, unlimited notes, 5 devices) and Team ($8/user/month, shared notebooks and admin controls).

Q: How do I cancel my subscription?
A: Go to Settings > Billing > Cancel plan. Access continues until the end of the paid period. Your notes are kept and the account moves to Free.

Q: Can I get a refund?
A: Refunds are available within 14 days of the first payment on a plan. Renewal payments are not refundable.

Q: How do I export my notes?
A: Go to Settings > Data > Export. Choose Markdown or PDF. Large exports are emailed as a download link.

Q: Does NoteNest work offline?
A: Yes, on the desktop and mobile apps. Changes sync automatically when you reconnect. The web app needs a connection.

Q: Is my data encrypted?
A: Notes are encrypted in transit (TLS) and at rest (AES-256). End-to-end encryption is not currently available.

Q: How do I share a notebook?
A: Open the notebook, select Share, and enter an email address. Sharing is available on Plus and Team plans.

Q: Why is sync not working?
A: Check that you are signed in to the same account on every device and that the app is up to date. If it still fails, sign out and back in.

Q: How do I delete my account?
A: Go to Settings > Account > Delete account. Deletion is permanent after 30 days.
`.trim();
