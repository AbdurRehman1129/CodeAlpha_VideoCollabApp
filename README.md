# CodeAlpha_VideoCollabApp

Real-time communication app: multi-user video calling, screen sharing, file sharing,
collaborative whiteboard, encrypted chat/files and JWT authentication.

**Stack:** Node.js, Express, MongoDB (Mongoose), Socket.io, WebRTC, React (Vite), Web Crypto API.

> Work in progress. Full README is added in Phase 35.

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
