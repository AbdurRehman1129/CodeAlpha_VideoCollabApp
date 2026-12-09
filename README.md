# CodeAlpha_VideoCollabApp

Real-time communication app: multi-user video calling, screen sharing, file sharing,
collaborative whiteboard, encrypted chat/files and JWT authentication.

**Stack:** Node.js, Express, MongoDB (Mongoose), Socket.io, WebRTC, React (Vite), Web Crypto API.

## Features

- **Pre-join screen:** preview your camera, check the microphone level, pick the microphone, camera and speaker (speaker choice works in Chrome and Edge) and switch mic/camera on or off before entering.
- **Whiteboard with a drawing turn:** only one person draws at a time, everybody else watches (they can still zoom and move their own view). The server enforces it. The host can take over, stop somebody, or switch drawing off for participants. Idle turns end after 90 seconds.
- **Undo / redo** of your own strokes (Ctrl+Z / Ctrl+Y), synced to everyone, and **Save PNG** to download the board.
- Profile page with a sharp 256px photo (stored as a base64 data URL, about 15-30 KB).

## Run everything with Docker

```bash
cp .env.docker.example .env      # set JWT_SECRET (instructions inside the file)
docker compose up --build
```

Open <http://localhost:8080> (use `localhost`, the camera needs localhost or https). The API is on port 5000 and MongoDB data is kept in a Docker volume.

## Tests

| Where | Command | What it checks |
|-------|---------|----------------|
| `server/` | `npm run check` | every server file parses |
| `server/` | `npm test` | whiteboard drawing turn, host takeover, idle expiry, undo (no database needed) |
| `client/` | `npm test` | chat/file encryption and file transfer |
| `server/` | `npm run test:whiteboard -- <token> <roomId>` | live socket test against a running server |

GitHub Actions (`.github/workflows/ci.yml`) runs the checks, the tests, the client build and both Docker builds on every push and pull request.

## Run the server (dev)

```bash
cd server
cp .env.example .env      # then fill in MONGO_URI and JWT_SECRET
npm install
npm run dev
```

## Room lifetime

A room ID only lives as long as the meeting, like in Meet, Zoom or Teams:

- When the last person leaves, the room is deleted after `ROOM_EMPTY_GRACE_SECONDS` (default 120). The grace time lets someone refresh the page or lose their connection briefly and come straight back.
- A room nobody ever joined is deleted after `ROOM_UNUSED_TTL_MINUTES` (default 120).
- The host can press **End for everyone** in the call: everybody is removed and the ID stops working at once.
- A cleanup job runs every `ROOM_SWEEP_SECONDS` (default 30) and also removes old rooms left over from earlier versions.

Test it: start the server with `ROOM_EMPTY_GRACE_SECONDS=3 ROOM_SWEEP_SECONDS=1`, then run `node scripts/test-lifecycle.js <host-jwt> <guest-jwt>` in `server/`.

## Host controls

- **Waiting room:** everybody except the host waits until the host presses **Admit** (or **Deny**). People the host let in can refresh or reconnect without asking again. Turn it off for testing with `ROOM_REQUIRE_APPROVAL=false`.
- **Mute / camera:** the host clicks a person's video tile and gets two buttons. **Mute** and **Stop camera** work at once. **Ask to unmute** and **Ask to start camera** send a request that the person accepts or ignores (nobody can switch on your microphone or camera for you, same as Meet and Zoom).
- Test: `node scripts/test-admission.js <host-jwt> <guest-jwt>` in `server/` (two different accounts).
