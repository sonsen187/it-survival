# Kiến trúc & netcode

## 1. Tổng quan

```mermaid
flowchart LR
  subgraph Browser
    IN[Input + HUD]
    PRED[Prediction]
    INT[Interpolator]
    R[Three.js / VFX / SFX]
  end
  subgraph Server[Node + ws]
    Q[Input queues]
    SIM[stepMatch 30Hz]
    SNAP[Snapshot 20Hz + AOI]
    BOT[Bot brains]
  end
  SHARED[(packages/sim)]
  PROTO[(packages/protocol)]

  IN --> PRED
  PRED -- "input JSON (30Hz)" --> Q
  Q --> SIM
  BOT --> Q
  SIM --> SNAP
  SNAP -- "snapshot JSON (20Hz)" --> INT
  INT --> R
  PRED --> R
  SHARED --- PRED
  SHARED --- SIM
  PROTO --- PRED
  PROTO --- SIM
  PROTO --- SNAP
```

- **Một process server** giữ một phòng toàn cầu, tối đa 12 entity, bot lấp phần còn lại.
- Client gửi **ý định** (hướng di chuyển, hướng ngắm, cast, đòn thường, target) — không gửi vị trí/damage.
- Server mô phỏng bằng `packages/sim`, gửi snapshot đã lọc theo vùng nhìn.
- Client dự đoán phần của mình, hòa giải theo `ack`, nội suy người khác.

## 2. Packages

| Package | Trách nhiệm | Ràng buộc |
|---|---|---|
| `packages/sim` | Toàn bộ luật chơi: di chuyển, collision, kit, ability, projectile, zone, damage, loot, swap | Thuần TS; **không** import Three/Node/DOM; deterministic theo tick |
| `packages/protocol` | Kiểu message client/server, import type từ sim | Chỉ type, không logic runtime |
| `apps/server` | WebSocket, phòng/lobby, queue input, bot, snapshot, rate limit, AOI | Authoritative; chỉ dùng sim + protocol |
| `apps/client` | Input, prediction, interpolation, render, HUD, audio, practice | Không tự quyết damage/cooldown/vị trí cuối cùng |

`packages/sim` được cả client (prediction/practice) và server dùng chung, nên một thay đổi luật chơi phải tương thích cả hai phía.

## 3. Quyền hạn (authority)

- Client gửi `moveX/moveZ` đã chuẩn hóa, `aimX/aimZ`, `cast`, `attack`, `targetId`.
- Server:
  - giới hạn vector di chuyển, gia tốc, collision, biên map;
  - kiểm tra cooldown, tầm, LoS, trạng thái stun/root/swap;
  - tính damage, shield, dome, execute, stack, hồi cooldown khi kill;
  - quyết định trúng/trượt, chết, loot rơi, zone.
- Client chỉ hiển thị; `Prediction` là bản sao tạm để giảm cảm giác trễ, luôn bị kéo về trạng thái server.

### Input budget

- Mỗi tick server chỉ tiêu thụ **1 input/người**; input dư nằm trong queue cho tick sau.
- Queue tối đa **3**; input cũ bị bỏ khi tràn.
- Nhờ vậy client gửi dồn không thể nhân tốc độ di chuyển (trước đây xử lý tới 3 input/tick → lỗi 3× speed đã vá).

## 4. Prediction & reconciliation

`apps/client/src/predict.ts`

1. Mỗi input local được áp bằng chính `stepPlayer`/`tryCast`/`tryBasicAttack` của sim.
2. Input được lưu vào `pending` (tối đa 120) kèm `seq`.
3. Snapshot chứa `ack` của người chơi; client:
   - lấy state server tại `ack`,
   - bỏ pending đã được ack,
   - replay các input chưa ack,
   - giữ cooldown dự đoán cho cast/basic chưa được server xử lý.
4. Sai lệch vị trí được làm mượt bằng offset `ex/ez` giảm dần, không snap vị trí hiển thị.

Cast local có `cid`; server trả `rejected` nếu cast không hợp lệ, client xóa hiệu ứng dự đoán. Basic hiện là hitscan server-side: client không dự đoán damage, chỉ dự đoán cooldown/animation; số damage và tracer đến từ snapshot.

## 5. Interpolation

`Interpolator` giữ tối đa 30 snapshot, ước lượng offset đồng hồ server, và render người khác tại **server time − 100ms**:

- nội suy vị trí/góc giữa 2 snapshot kẹp thời gian;
- effect cũng nội suy theo cùng cửa sổ;
- effect do local dự đoán được chèn với id âm, có `cid` để lọc khi effect server tương ứng xuất hiện.

## 6. Tick, snapshot, AOI

- Tick server: **30Hz** (`TICK_RATE`), bước cố định `1/30s`.
- Snapshot: **20Hz** (`SNAPSHOT_RATE`), gửi riêng cho từng người.
- AOI bán kính **72m**:
  - `players`: luôn có self; người khác phải trong 72m và không stealth;
  - `effects`, `loot`, `hits`: lọc theo vị trí trong 72m;
  - `kills`, `zone`, `alive`: global.
- Fog trong client (55–95m) chỉ là hình ảnh; **AOI server mới là giới hạn thông tin thật**.
- Server không gửi người đang stealth cho người khác; client coi việc biến mất khỏi snapshot là mất dấu.

## 7. Mô phỏng

`packages/sim/src/step.ts` — `stepMatch(state, queues, map, options?)`:

1. Với mỗi player còn sống: lấy tối đa 1 input trong queue (hoặc idle), xử lý cast/attack rồi `stepPlayer`; facing đòn/cast được giữ lại sau movement.
2. `stepPlayer`: giảm cooldown/trạng thái, xử lý swap, chuẩn hóa di chuyển, gia tốc, collision, gán yaw theo hướng di chuyển, `ack`.
3. `separatePlayers` (đẩy body khỏi chồng nhau), `pickUpLoot`, `applyZone`, `stepEffects` (projectile/AoE), `stepStatuses` (Burn/Mark/Sunder), kiểm tra kết thúc trận.
4. `options` cho phép tắt `zone`/`loot`/`end` — dùng cho phòng tập.

Chi tiết:

- Không dùng physics engine; collision là AABB (`pushOut`, `moveAndCollide`, `segmentBlocked`).
- Projectile di chuyển theo tick và dùng swept segment, dừng khi vào box hoặc trúng player.
- Kỹ năng là data (`KITS`), validate role/archetype lúc import; đòn thường có splash/execute/shield-bash.
- Status data-driven: Burn stack + F detonate, Mark + basic/F bonus, Sunder +15% damage nhận; tick sau effects.
- Zone là timeline thuần theo tick (`zoneForTick`), damage theo giây × `TICK_DT`.
- Mọi thứ diễn ra theo tick, không phụ thuộc `Date.now`/`performance.now` (trừ bot reaction dùng tick).

## 8. Client render & cảm giác

- Camera top-down cố định hướng, cao ~42, lùi ~26, fov 50; `?cam=` (DEV) chỉnh scale 0.3–2.
- Nhân vật: GLTFLoader + `SkeletonUtils.clone`; một SkinnedMesh/nhân vật (body + props đã merge, 1 primitive), scale theo xương `head`–`foot` ~1.55m; fallback cylinder khi asset lỗi.
- Animation 2 layer: lower/upper split, strafe/backpedal, additive Hit flinch; cast/basic chỉ chiếm upper body; death full-body.
- Render batching: map box InstancedMesh, loot instanced + glow Points, tracer LineSegments, bars/shadows InstancedMesh; frustum culling bật.
- VFX: pool hạt additive + bụi, shockwave, flash, trail projectile, vòng telegraph, status ring (Bị Thương/Tê Liệt/Khiên/Giảm ST), tường bão, blob shadow, camera trauma; VFX riêng theo 15 skill (kiếm khí, phi kiếm, âm dương trận, lốc chùy, rồng lửa, hỏa xà, hỏa trận).
- SFX: WebAudio tổng hợp (không asset), reverb IR sinh tại chỗ, compressor master, voice cap 32, dedupe; voice ưu tiên ≥2 giữ ~8 slot, âm thanh theo khoảng cách dùng level 0–1 với gain per-voice, ambient/storm là noise loop lọc tạo khi unlock, heartbeat khi máu dưới 25%.
- Đòn thường: ring tầm khi giữ LMB/Space, lock `Tab`, auto-walk tới tầm, tracer/impact riêng theo skill từ hit event; cast có vòng cảnh báo windup + thanh cast.
- Nhân vật không xoay theo chuột: movement-facing, attack/cast-facing; tooltip 15 skill khi hover HUD; phím 1-4 và nút tròn mobile.

## 9. Luồng dữ liệu một input

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>C: đọc input, resolve target/lock
  C->>C: Prediction.applyLocal
  C->>S: input {seq, move, aim, cast?, attack?, at?}
  S->>S: queue (max 3), stepMatch 1 input/tick
  S-->>C: snapshot {ack, players, effects, hits, zone, alive}
  C->>C: reconcile(ack) + replay pending
  C->>C: nội suy 100ms, render, HUD
```

## 10. Quyết định thiết kế

| Quyết định | Lý do |
|---|---|
| Top-down 3D thay vì third-person | Giữ cảm giác Liên Quân, giảm chi phí animation/asset/netcode, AOI ngắn |
| Không máy bay/nhảy dù | Bỏ hẳn một hệ thống; spawn ngẫu nhiên trên vòng ground |
| Sim thuần dùng chung | Prediction/practice/server chạy cùng luật, tránh lệch |
| JSON protocol | 12 người, băng thông nhỏ; ưu tiên đơn giản; binary chỉ khi cần |
| Không physics engine | Kiểm soát chính xác, netcode ổn định, ít phụ thuộc |
| AOI 72m + fog | Giảm băng thông và chặn wallhack/zoom hiệu quả hơn ẩn UI |
| SFX tổng hợp | Không asset, không license, offline |
| Icon SVG tự vẽ | Tránh pack CC-BY, giữ CC0/no-attribution |

## 11. Khoảng trống đã biết

- **Không có lag-compensation rewind**: server dùng vị trí hiện tại; đòn thường auto-target và projectile server-side giảm vấn đề, nhưng hitbox không được tua về quá khứ.
- Một phòng/process, không matchmaking/sharding.
- Không persistence, không account, không rank.
- Client hardcode `ws://hostname:8080` (xem [deployment](deployment.md)).
- Test tự động hiện có `npm test` (sim/prediction/status); checklist tay ở [development](development.md).
