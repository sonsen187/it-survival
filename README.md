# IT Survival

Battle royale **top-down 3D chạy trên trình duyệt**, phong cách Liên Quân: 12 slot, bot lấp phòng, 3 kit có 4 kỹ năng + nội tại, vòng bo thu nhỏ, loot/đổi kit, phòng tập local.

- Client: **Vite + TypeScript + Three.js**
- Server: **Node + `ws`**, mô phỏng authoritative
- Mô phỏng dùng chung: **`packages/sim`** (thuần TypeScript, không phụ thuộc Three/Node)
- Giao thức: **`packages/protocol`** (JSON qua WebSocket)

> Trạng thái: prototype chơi được. Chưa có tài khoản, rank, matchmaking hay bản deploy production.

## Tính năng

- 12 slot/trận; người vào lobby được xếp ngẫu nhiên vào vòng spawn, bot tự lấp đủ 12.
- Không có máy bay/nhảy dù: spawn trực tiếp trên mặt đất.
- 3 kit: **Hỏa Linh** (mage), **Hắc Ảnh** (assassin), **Thiết Bích** (tank) — mỗi kit 4 kỹ năng chủ động + 1 nội tại.
- Đòn thường kiểu Liên Quân: tự chọn mục tiêu, khóa mục tiêu bằng `Tab`, hiện vòng tầm khi giữ chuột, tự đi vào tầm nếu địch ở rìa.
- Vòng bo theo mốc thời gian, sát thương tăng dần, sudden death.
- Loot kit/heal; đổi kit mất 1 giây, bị đánh sẽ hủy; kit nhặt giữ cooldown của kit rơi.
- Netcode: server 30Hz, snapshot 20Hz, client prediction + reconciliation, nội suy 100ms, AOI 72m.
- Phòng tập local `?practice`: dummy respawn, đo DPS, reset cooldown, đổi máu dummy.
- Nhân vật CC0 (KayKit Adventurers), animation state machine; VFX pool; SFX tổng hợp WebAudio (không có file âm thanh).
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
| Giữ `LMB` | Đòn thường: hiện vòng tầm, tự target, tự đi vào tầm |
| `Q` `E` `R` `F` | 4 kỹ năng của kit |
| `Tab` / `Shift+Tab` | Khóa mục tiêu kế tiếp / trước đó (chỉ ảnh hưởng đòn thường) |
| `M` | Bật/tắt âm thanh |
| `F3` | Ẩn/hiện debug HUD |
| `T` / `H` / `G` | Trong phòng tập: reset cooldown / hồi máu / hồi dummy |

Chỉ hỗ trợ **desktop Chrome/Edge** với chuột; không hỗ trợ mobile.

## Chế độ

- **Online**: một phòng toàn cầu trên server; lobby 5 giây sau khi có người, chọn kit, trận bắt đầu. Người vào khi trận đang chạy sẽ xếp hàng chờ trận sau.
- **Practice** (`?practice`): mô phỏng chạy hoàn toàn trong browser, không kết nối server. 3 dummy, panel bên phải, không zone/loot/kết thúc trận.

## Công nghệ

| Thành phần | Công nghệ |
|---|---|
| Client | Vite 6, TypeScript strict, Three.js 0.170 |
| Server | Node, `ws` 8, `tsx` |
| Mô phỏng | TypeScript thuần, tick 30Hz, collision AABB tự viết |
| Giao thức | JSON qua WebSocket |
| Nhân vật | glTF (GLTFLoader + SkeletonUtils), KayKit CC0 |
| Âm thanh | WebAudio tổng hợp, không asset |
| UI | HTML/CSS + SVG icon tự vẽ |

## Cấu trúc repo

```text
.
├─ apps/
│  ├─ client/          # Vite + Three.js, HUD, input, render, practice
│  │  ├─ public/models # mage.glb / rogue.glb / knight.glb (CC0)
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

Không có test runner tự động; kiểm tra hiện tại là typecheck + build + checklist tay (xem [docs/development.md](docs/development.md)).

## Hiệu năng & asset

- Bundle client: ~642 KB JS (≈175 KB gzip) + ~7.6 KB CSS (≈2.3 KB gzip).
- Model nhân vật: ~10.8 MB cho 3 file GLB (mỗi file ~3.6 MB, chứa ~76 animation clip; game dùng 10 clip).
- Tổng first load thực tế ~11 MB — **vượt mục tiêu ≤8 MB**; hướng tối ưu: strip bớt clip, nén texture/geometry.
- Mục tiêu 60fps trên GPU tích hợp; cảnh thường ~60 draw call, ~20k triangle.
- Server: 30 tick/s, 20 snapshot/s, 12 entity/trận, một phòng/process.

## Tài liệu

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
- Chưa có bộ test tự động.
- Code chưa chọn giấy phép; asset nhân vật là CC0 (xem docs/credits.md).

## Roadmap gần

1. Deploy thử (static client + server, wss).
2. Strip/nén GLB để giảm first load.
3. Thêm kit/bản đồ, cân bằng số liệu.
4. Nếu làm rank/kinh tế: tài khoản, kết quả server-side, replay/anti-cheat heuristics.
