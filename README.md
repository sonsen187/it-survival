# IT Survival

Battle royale **top-down 3D chạy trên trình duyệt**, phong cách Liên Quân: 20 slot, bot lấp phòng, 3 kit có 4 kỹ năng chủ động, vòng bo thu nhỏ, loot/đổi kit, phòng tập local.

- Client: **Vite + TypeScript + Three.js**
- Server: **Node + `ws`**, mô phỏng authoritative
- Mô phỏng dùng chung: **`packages/sim`** (thuần TypeScript, không phụ thuộc Three/Node)
- Giao thức: **`packages/protocol`** (JSON qua WebSocket)

> Trạng thái: prototype chơi được. Chưa có tài khoản, rank, matchmaking hay bản deploy production.

## Tính năng

- 20 slot/trận; người vào lobby được xếp ngẫu nhiên vào vòng spawn, bot tự lấp đủ 20.
- Không có máy bay/nhảy dù: spawn trực tiếp trên mặt đất, **bắt đầu tay không**.
- 3 bộ vũ khí: **Thái Hư Kiếm Tông** (kiếm), **Hám Sơn Chùy Môn** (song chùy), **Xích Diễm Long Bang** (hỏa chưởng) — mỗi bộ 1 đánh thường 3 nhịp nhanh + nhịp cuối tụ lực + 4 kỹ năng chủ động; dữ liệu nằm trong `packages/sim/src/kits.ts`.
- Nhặt vũ khí dưới đất bằng `V` (1 giây): nhận cả animation set + skill; HP giữ % và cooldown đi theo món đồ.
- Đòn thường kiểu Liên Quân: tự chọn mục tiêu, khóa mục tiêu bằng `Tab`, hiện vòng tầm khi giữ `LMB`/`Space`, tự đi vào tầm nếu địch ở rìa; combo 3 nhịp nhanh + nhịp cuối tụ lực, buffer 0,25s, không hồi chiêu/GCD; đánh thường cần mục tiêu còn sống trong tầm, đứng yên lúc vung (windup + active) rồi chạy tiếp được sau khi trúng.
- Nhân vật xoay theo hướng di chuyển hoặc hướng đánh, không xoay theo chuột; hover skill để xem mô tả.
- Vòng bo theo mốc thời gian, sát thương tăng dần, sudden death.
- Loot vũ khí/heal; đổi vũ khí mất 1 giây, bị đánh sẽ hủy; vũ khí rơi giữ cooldown.
- Netcode: server 30Hz, snapshot 20Hz, client prediction + reconciliation, nội suy 100ms, AOI 72m.
- Phòng tập local `?practice`: dummy respawn, đo DPS, reset cooldown, đổi máu dummy.
- Nhân vật CC0 (Quaternius Universal Base/Animation/Outfits), 1 SkinnedMesh/nhân vật, animation full-body 23 clip; VFX pool; SFX tổng hợp WebAudio (không có file âm thanh), voice ưu tiên + ambient/storm theo vòng bo.
- Bảo mật cơ bản: input budget, rate limit, `maxPayload`, lọc AOI, sanitize tên, debug chỉ bật ở DEV.

## Chạy nhanh

Yêu cầu: **Node.js 20+** (đã chạy với Node 26), npm.

```bash
npm install
```

Mở 2 terminal:

```bash
# Terminal 1 — game server (ws://localhost:8080)
npm run dev:server

# Terminal 2 — client (http://localhost:5173)
npm run dev:client
```

Mở:

- Online: <http://localhost:5173>
- Phòng tập: <http://localhost:5173/?practice>

Build client và chạy server kiểu production:

```bash
npm -w @is/client run build       # -> apps/client/dist
npm -w @is/server start           # tsx src/index.ts, PORT mặc định 8080
```

## Điều khiển

| Phím / chuột | Tác dụng |
|---|---|
| `W A S D` hoặc phím mũi tên | Di chuyển |
| Chuột | Ngắm (chiếu xuống mặt đất) |
| Giữ `LMB` hoặc `Space` | Đòn thường: hiện vòng tầm, tự target, tự đi vào tầm (hai phím độc lập) |
| `1` `2` `3` `4` | 4 kỹ năng của kit (giữ để xem tầm, thả để dùng) |
| `Tab` / `Shift+Tab` | Khóa mục tiêu kế tiếp / trước đó (chỉ ảnh hưởng đòn thường) |
| `V` | Nhặt kit gần đó (trong 1.2m, không đang đổi kit) |
| Hover slot / tên kit | Xem mô tả kỹ năng |
| `M` | Bật/tắt âm thanh |
| `F3` | Ẩn/hiện debug HUD |
| `T` / `H` / `G` | Trong phòng tập: reset cooldown / hồi máu / hồi dummy |

Chỉ hỗ trợ **desktop Chrome/Edge** với chuột; không hỗ trợ mobile.

## Chế độ

- **Online**: một phòng toàn cầu trên server; lobby 5 giây sau khi có người, mọi người vào trận **tay không** rồi nhặt vũ khí trên map. Người vào khi trận đang chạy sẽ xếp hàng chờ trận sau.
- **Practice** (`?practice`): mô phỏng chạy hoàn toàn trong browser, không kết nối server. 3 dummy, panel bên phải, không zone/loot/kết thúc trận.

## Công nghệ

| Thành phần | Công nghệ |
|---|---|
| Client | Vite 6, TypeScript strict, Three.js 0.170 |
| Server | Node, `ws` 8, `tsx` |
| Mô phỏng | TypeScript thuần, tick 30Hz, collision AABB tự viết |
| Giao thức | JSON qua WebSocket |
| Nhân vật | glTF (GLTFLoader + SkeletonUtils), Quaternius CC0 |
| Âm thanh | WebAudio tổng hợp, không asset; voice cap 32, ưu tiên giọng, ambient/storm theo vòng bo |
| UI | HTML/CSS + SVG icon tự vẽ |

## Cấu trúc repo

```text
.
├─ apps/
│  ├─ client/          # Vite + Three.js, HUD, input, render, practice
│  │  ├─ public/models # wuxia_male.glb + wuxia_anims.glb (CC0)
│  │  └─ src/          # main, render, predict, input, net, audio, vfx, practice...
│  └─ server/          # ws server, room loop, bots
├─ packages/
│  ├─ sim/             # mô phỏng thuần: kits, abilities, zone, collision, step
│  └─ protocol/        # kiểu message client/server
├─ docs/               # tài liệu chi tiết
├─ package.json        # npm workspaces
└─ tsconfig.base.json
```

## Scripts

| Lệnh | Việc |
|---|---|
| `npm run dev:server` | Chạy server với `tsx watch` (restart khi sửa server/sim) |
| `npm run dev:client` | Vite dev server tại 5173 |
| `npm run typecheck` | Typecheck toàn bộ 4 workspace |
| `npm -w @is/client run build` | Build static client vào `apps/client/dist` |
| `npm -w @is/server start` | Chạy server không watch |
| `npm -w @is/server run dev` | Alias `tsx watch` |
| `npm run optimize:wuxia` | Nén lại GLB nhân vật wuxia (dedup/prune/WebP 512) |
| `npm test` | Test sim: loot/swap, zone, projectile, reconcile, telemetry |

Kiểm tra tự động: `npm test` + `npm run typecheck` + build; checklist tay xem [docs/development.md](docs/development.md).

## Hiệu năng & asset

- Bundle client: ~811 KB JS (≈220 KB gzip) + ~12.8 KB CSS (≈3.4 KB gzip).
- Nhân vật: 2 file GLB — `wuxia_male.glb` (~1.2 MB) + `wuxia_anims.glb` (~1.5 MB), 23 clip dùng chung.
- Tổng first load thực tế ~3.2 MB (chưa nén), vẫn nằm dưới mục tiêu ≤8 MB.
- Mục tiêu 60fps trên GPU tích hợp; practice 4 nhân vật ~18–22 draw call, ~30k triangle (F3); 20 người ước tính ~40–50 draw call, ~90k triangle.
- Server: 30 tick/s, 20 snapshot/s, 20 entity/trận, một phòng/process.

## Tài liệu

- [Tiến trình & việc còn lại](docs/progress.md)
- [Kiến trúc & netcode](docs/architecture.md)
- [Giao thức WebSocket](docs/protocol.md)
- [Gameplay, kit, bản đồ, phòng tập](docs/gameplay.md)
- [Phát triển & kiểm chứng](docs/development.md)
- [Bảo mật & chống gian lận](docs/security.md)
- [Deploy](docs/deployment.md)
- [Credit & giấy phép asset](docs/credits.md)

## Giới hạn đã biết

- Chỉ desktop; mobile không hỗ trợ.
- Một phòng/process, không matchmaking, không lưu dữ liệu, không tài khoản.
- Client hardcode `ws://<hostname>:8080`; deploy HTTPS cần sửa URL/proxy (xem docs/deployment.md).
- Không có lag-compensation rewind; server dùng vị trí hiện tại, bù bằng AOI ngắn và auto-target.
- Code chưa chọn giấy phép; asset nhân vật là CC0 (xem docs/credits.md).

## Roadmap gần

1. Deploy thử (static client + server, wss).
2. Thêm kit/bản đồ, cân bằng số liệu.
3. Nếu làm rank/kinh tế: tài khoản, kết quả server-side, replay/anti-cheat heuristics.
