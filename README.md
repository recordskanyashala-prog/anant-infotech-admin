# Anant Infotech Image Cutter Admin Panel

## What it does
- Upload the master `IMAGE CUTTER SOFTWARE.html`.
- Existing users are automatically regenerated from the newly uploaded master.
- Create User IDs and passwords manually.
- Generated files freeze the User ID and leave only password entry available.
- Receives usage events from generated files and records client IP, event, file name, timestamp and photo count.
- Dashboard shows users and total tracked photos.

## Run
1. Install Node.js 18+.
2. Open this folder in a terminal.
3. Run `npm start`.
4. Open `http://localhost:3000`.

## Production
Set `PUBLIC_BASE_URL` to the public HTTPS URL of this app before starting the server, for example:
`PUBLIC_BASE_URL=https://your-domain.example npm start`

For automatic IP/photo tracking from remote PCs, the generated HTML must be able to reach the deployed server. If the user is offline, the cutter still works but the event cannot be sent.

## Important security note
Because the Image Cutter is an HTML file running on a user's PC, a password embedded in the HTML can be inspected by a technically skilled user. This design is suitable for the requested offline-style license workflow, but for strong anti-copy protection use a server-side license check with a signed token and short-lived authorization.
