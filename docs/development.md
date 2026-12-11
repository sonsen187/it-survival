# Phát triển & kiểm chứng

## 1. Yêu cầu

- Node.js **20+** (dev hiện tại chạy Node 26), npm.
- Chrome/Edge desktop để chơi; không cần GPU rời.
- Windows/macOS/Linux đều được.

## 2. Cài & chạy

```bash
npm install
npm run dev:server   # ws://localhost:8080
npm run dev:client   # http://localhost:5173
```

- Vite phục vụ client; server dùng `tsx watch`.
- Sửa file trong `apps/server` hoặc `packages/sim` sẽ restart server và **rớt WebSocket** — reload tab.
- Sửa client thường được HMR; nếu không ăn, reload tab hoặc `touch` file.

Build/typecheck:

```bash
npm run typecheck
npm -w @is/client run build
npm -w @is/server start        # chạy server không watch
```

## 3. Tham số URL

| Tham số | Tác dụng | Môi trường |
|---|---|---|
| `?lag=150` | Giả lập RTT 150ms (delay nửa RTT mỗi chiều) | DEV |
| `?fps=uncapped` | Bỏ vsync, chạy vòng game bằng `setTimeout(0)` | DEV |
| `?cam=0.45` | Zoom camera 0.3–2 (debug) | DEV |
| `?practice` | Phòng tập local, không kết nối server | mọi build |

Ví dụ:

```text
http://localhost:5173/?lag=150
http://localhost:5173/?practice&fps=uncapped
```

## 4. Debug handle

Chỉ DEV:

```js
window.__m0 = { net, pred, interp, world, sfx }   // sau khi trận bắt đầu
window.__practice = practice                      // khi mở ?practice
```

Gợi ý:

```js
__m0.pred.state                     // state local
__m0.pred.pending.length            // input chưa ack
__m0.interp.buf.at(-1).players      // snapshot mới nhất (Map)
__m0.world.localId
__practice.player
__practice.remotes()
```

`F3` bật/tắt debug HUD.

## 5. Bản đồ code

| File | Việc |
|---|---|
| `apps/client/src/main.ts` | Khởi động, frame loop, input→prediction/net, lock/auto-walk, practice wiring, HUD |
| `apps/client/src/predict.ts` | `Prediction` (reconcile) + `Interpolator` (nội suy) |
| `apps/client/src/render.ts` | `World`: scene, camera, map, nhân vật, animation, VFX, ring/tracer |
| `apps/client/src/input.ts` | Phím/chuột, cast queue, lock cycle |
| `apps/client/src/net.ts` | WebSocket, lag giả lập, ping |
| `apps/client/src/characters.ts` | GLTFLoader + clone, model theo kit |
| `apps/client/src/audio.ts` | SFX tổng hợp WebAudio |
| `apps/client/src/vfx.ts` | Particle/shockwave/flash/texture |
| `apps/client/src/icons.ts` | SVG icon + palette kit |
| `apps/client/src/practice.ts` | Sim local + dummy + API phòng tập |
| `apps/server/src/index.ts` | WS, lobby/match loop, snapshot, AOI, rate limit |
| `apps/server/src/bot.ts` | Bot brain 3 mức |
| `packages/sim/src/step.ts` | `stepPlayer`, `stepMatch` |
| `packages/sim/src/abilities.ts` | Cast, basic, projectile, AoE, damage |
| `packages/sim/src/skill.ts` | Schema skill (timeline, hit shape, status, buff) |
| `packages/sim/src/kits.ts` | Data 3 kit + validate |
| `packages/sim/src/zone.ts` | Timeline bo |
| `packages/sim/src/collision.ts` | AABB, LoS |
| `packages/sim/src/map.ts` | ARENA, box, spawn, loot |
| `packages/protocol/src/index.ts` | Kiểu message |

## 6. Thêm kit

1. `packages/sim/src/kits.ts`: thêm `KitDef` (id, name, hp, atk, speed, emblem, color, color2, basic, 4 abilities), thêm vào `KITS` và `KIT_IDS`; `validateKit` kiểm tra slot 0..3 + id duy nhất.
2. Mỗi skill khai báo `timeline` (windup/active/recovery), `hits[]` (hình, tầm, damage % ATK, status, field), `anim` (clip + spin/arc), `fx`, `sfx`, `icon`.
3. `apps/client/src/icons.ts`: thêm 128×128 SVG cho emblem + basic + 4 skill.
4. `apps/client/src/audio.ts`: thêm bank synth theo `sfx` id.
5. `apps/client/src/characters.ts`: model theo `KIT_MODEL`; VFX theo `fx` id trong `render.ts`.
6. Nếu muốn kit rơi trên map: thêm `kitSpawns` trong `map.ts`.
7. `npm run typecheck`, `npm test`, `npm run balance` (200 trận/cặp).

## 7. Thêm hiệu ứng kỹ năng

1. `packages/sim/src/skill.ts`: thêm field vào `HitDef`/`BuffDef`/`FieldDef` nếu cần.
2. `packages/sim/src/abilities.ts`: spawn/xử lý trong `beginCastActive`/`executeCastHits`/`stepEffects`.
3. `apps/client/src/render.ts` hoặc `vfx.ts`: thêm renderer theo `ability` id; telegraph theo `Pose.cast`.
4. `packages/protocol` chỉ cần sửa nếu snapshot mang field mới.
5. Typecheck + test vùng trúng/cooldown/timeline/status.

## 8. Kiểm chứng

Test tự động chạy bằng `node:test` qua `tsx` (deterministic, không cần mạng/server):

```bash
npm test        # tsx --test tests/*.test.ts
```

Phạm vi: loot heal/swap, zone, cast 3 pha (windup bị choáng, cooldown từ active, GCD), 3 kit × (basic + 4 skill), 5 hình vùng trúng, ramp, CC diminishing, wounded, evade/DR/shield, prediction reconcile. Thêm test mới vào `tests/*.test.ts`.

Vẫn nên chạy:

```bash
npm run typecheck
npm -w @is/client run build
```

Checklist tay:

- [ ] Lobby vào trận tay không; đủ 20 slot; nhặt vũ khí bằng `V`.
- [ ] Di chuyển, biên map, collision; bot di chuyển.
- [ ] Giữ LMB: vòng tầm hiện; thả: ẩn ngay; đòn thường trúng target gần nhất/lock.
- [ ] Tab/Shift+Tab đổi lock; lock mất khi chết/stealth/ra 30m.
- [ ] Auto-walk khi target ở rìa tầm; root/stun không đi.
- [ ] 4 skill mỗi kit + đánh thường: timeline 3 pha, cooldown, damage, vùng trúng, status.
- [ ] Loot heal/kit; swap 1s; bị đánh hủy swap; maxHp đổi đúng.
- [ ] Zone đổi bán kính/damage; chết; kết quả; trận kế.
- [ ] `?practice`: dummy, respawn, đổi máu, reset CD, DPS/log.
- [ ] `?lag=150`: prediction không giật; cast bị reject được xóa.
- [ ] 0 lỗi console; F3/M hoạt động.

Test sim nhanh bằng script tạm (nhớ xóa):

```ts
import { ARENA, createMatch, stepMatch } from '@is/sim';
const s = createMatch(['a'], ARENA);
const q = new Map([['a', [{ seq: 1, moveX: 1, moveZ: 0, aimX: 0, aimZ: 1 }]]]);
stepMatch(s, q, ARENA);
console.log(s.players[0].x);
```

Chạy: `npx tsx tmp-test.ts`.

Test WS (AOI/rate/payload) có thể viết script `ws` tạm; xem docs/security.md.

## 9. Quy ước

- TypeScript strict; ưu tiên type rõ, tránh `any`.
- `packages/sim` **không** import Three, Node, DOM, `performance`/`Date.now` cho logic tick.
- UI tiếng Việt; identifier code tiếng Anh.
- Protocol là nguồn sự thật; thêm field nên optional.
- Không tin client: mọi damage/cooldown/vị trí cuối do server.
- Giữ input budget 1/tick; đừng nới nếu không có lý do.
- Asset chỉ dùng CC0/giấy phép rõ; ghi credit.
- Mỗi thay đổi sim phải chạy typecheck cả 4 workspace.

## 10. Lỗi thường gặp

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| Sửa server/sim nhưng client không thấy | `tsx watch` restart, WS rớt; reload tab |
| HMR không áp dụng | `touch` file hoặc reload |
| Vào trận không có skillbar | Đang ở trận live, bị xếp hàng; chờ trận sau |
| Cast bị mất / lệch | `?lag=150`; xem `__m0.pred.pending`, `rejected` |
| FPS thấp trong browser headless | Headless throttle `requestAnimationFrame`; dùng `?fps=uncapped` để đo logic |
| Rate limit đóng kết nối | Client gửi >120 message dồn hoặc >60/s kéo dài |
| Input không di chuyển | Kiểm tra `maxPayload`, `ack`, queue cap 3; xem HUD pending |
