# Monopoly-Style Realtime Bank App

Full-stack JavaScript app using Node.js, Express, Socket.IO, and a browser client.

## Features implemented

- 6-character room creation with a Bank (host) role.
- QR code generation for join link.
- Socket.IO events:
  - `create_room`
  - `join_room`
  - `request_transaction`
  - `request_pass_start`
  - `approve_transaction`
  - `reward_player`
  - `mark_player_in_jail`
  - `draw_card`
  - `reset_game`
- Bank-only validation for approvals and reset.
- In-memory game state with optional backend JSON fallback (`game-state.json`).
- Real-time game state updates to all clients.
- Player balances, jail state, pending approvals, and transaction history.
- Client-side caching in `sessionStorage` + `localStorage`.
- Realtime UI notifications.

## Project structure

```txt
.
├── package.json
├── server.js
├── game-state.json (auto-created)
└── public
    ├── index.html
    ├── style.css
    └── app.js
```

## Run locally

1. Install dependencies:

```bash
npm install
```

2. Start the server:

```bash
npm start
```

If you join from another device (phone/tablet), set a reachable base URL so QR points to your machine on LAN:

```bash
PUBLIC_BASE_URL=http://192.168.1.10:3000 npm start
```

3. Open in browser:

```txt
http://localhost:3000
```

4. Create a room in one tab (Bank), then join from other tabs/devices with room ID or QR link.

## Deploy public on Render

1. Push source code to GitHub.
2. In Render, choose `New +` -> `Blueprint` and connect your repo.
3. Render reads `render.yaml` and creates service automatically.
4. After deploy, open your public URL from Render to play.

Notes:
- App uses `PORT` from Render automatically.
- QR join link uses public host from request headers, so it works on Render domain.
- `game-state.json` on Render free instance is ephemeral (can reset on restart/sleep).

## Notes on game flow

- All player actions create pending requests.
- Bank approves requests from the Bank Console.
- `reward_player`, `mark_player_in_jail`, `draw_card`, and `reset_game` are Bank-only direct actions.
- History entries include:
  - `type` (`REWARD`, `RENT`, `FINE`, `PAYMENT`, `GO_REWARD`, `GO_SKIPPED`, `JAIL_MARK`, `CHANCE_CARD`, `FORTUNE_CARD`)
  - `from`
  - `to`
  - `amount`
  - `timestamp`
