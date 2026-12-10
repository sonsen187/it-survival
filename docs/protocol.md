# Giao thức WebSocket

Nguồn sự thật: `packages/protocol/src/index.ts`. Mọi thay đổi phải cập nhật client + server cùng lúc; hiện **không có version field**.

## 1. Transport

| Mục | Giá trị |
|---|---|
| URL client | `ws://<location.hostname>:8080` (hardcode trong `apps/client/src/net.ts`) |
| Định dạng | JSON UTF-8, một message/frame |
| `maxPayload` server | 4096 byte |
| Rate limit | token bucket 120, refill 60/s; vượt → đóng `1008 'rate'` |
| Frame quá lớn | WebSocket đóng `1009` |
| Input queue | tối đa 3, server xử lý 1 input/tick |
| Tick / snapshot | 30Hz / 20Hz |

## 2. Client → Server

### `join`

```ts
{ t: 'join'; name: string }
```

- Chỉ dùng một lần/connection; gửi lại bị bỏ qua.
- Tên được sanitize: bỏ `< > & " '` và control char, trim, cắt 24 ký tự, rỗng → `anon`.

### `pick`

```ts
{ t: 'pick'; kit: string }
```

- Chỉ nhận kit có trong `KITS` (`hoa_linh`, `hac_anh`, `thiet_bich`).
- Dùng trong lobby; gửi khi đang đấu không ảnh hưởng trận hiện tại.

### `input`

```ts
{
  t: 'input';
  seq: number;      // tăng dần
  mx: number;       // hướng di chuyển X, đã chuẩn hóa
  mz: number;       // hướng di chuyển Z
  ax: number;       // hướng ngắm X
  az: number;       // hướng ngắm Z
  cs?: number;      // cast slot 0..3 (phím 1-4)
  cx?: number;      // điểm cast X
  cz?: number;      // điểm cast Z
  cc?: number;      // cast cid để hồi đáp rejected
  ct?: string;      // id mục tiêu cho kỹ năng target
  ac?: number;      // attack cid
  atk?: number;     // 1 = đang giữ đòn thường
  at?: string;      // id mục tiêu đòn thường (lock)
  it?: 1;           // 1 = interact (nhặt kit) trong input này
}
```

- `mx/mz` bị server chuẩn hóa/giới hạn; client không gửi vị trí.
- `ax/az` vẫn dùng cho preview/local facing và fallback cast; **server không dùng để xoay nhân vật** (facing theo movement/attack).
- `cx/cz` được server kẹp theo tầm kỹ năng (`tryCast`).
- `at` chỉ là **gợi ý**; server kiểm tra target còn sống, trong tầm basic + LoS; nếu không hợp lệ sẽ tự chọn mục tiêu gần nhất.
- `it` là hành động một lần (không giữ): chỉ nhặt kit khi đang đứng trong 1.2m và không trong lúc đổi kit (`swapTicks === 0`). Heal vẫn tự động nhặt khi thiếu máu.
- Input không finite hoặc sai kiểu bị bỏ.

### `ping`

```ts
{ t: 'ping'; t0: number }
```

Server trả `{ t: 'pong', t0 }`; client dùng để hiển thị RTT.

## 3. Server → Client

### `welcome`

```ts
{
  t: 'welcome';
  id: string;            // id người chơi trong trận
  tickRate: number;      // 30
  snapshotRate: number;  // 20
  map: MapData;          // size, boxes, spawns, kitSpawns, healSpawns
}
```

### `lobby`

```ts
{
  t: 'lobby';
  state: 'countdown' | 'waiting';
  countdown: number;     // giây
  players: { id: string; name: string; kit: string }[];
}
```

- `countdown`: đang đếm ngược bắt đầu.
- `waiting`: trận đang chạy, người mới xếp hàng.

### `start`

```ts
{ t: 'start'; tick: number; spawn: { x: number; z: number }; kit: string }
```

Gửi cho người tham gia khi trận bắt đầu.

### `snapshot`

```ts
{
  t: 'snapshot';
  tick: number;
  players: PlayerState[];      // đã lọc AOI
  effects: EffectState[];      // đã lọc AOI
  loot: LootItem[];            // đã lọc AOI
  rejected: { owner: string; cid: number }[]; // cast bị từ chối của người nhận
  zone: { radius: number; damage: number; nextAt: number | null };
  alive: number;
  hits: HitEvent[];
  kills: {
    killer: string | null;
    victim: string;
    killerName: string;
    victimName: string;
  }[];
  actions: ActionEvent[];      // hành động của người khác trong AOI
}
```

- `players` luôn chứa chính người nhận; người khác chỉ khi trong **72m**.
- `effects`, `loot`, `hits` lọc theo 72m quanh người nhận.
- `kills`, `zone`, `alive` là global (kill feed toàn trận).
- `hits`: damage ≥ 5; hit đòn thường có thêm `sx/sz/basic` để client vẽ tracer; mọi hit có chủ sở hữu (đòn thường, chiêu, splash) mang thêm `kit` của người gây damage.
- `rejected`: để client xóa effect dự đoán theo `cid`.
- `actions`: server xóa hàng đợi mỗi snapshot; chỉ gửi hành động của người **khác** trong 72m (hành động của chính người nhận đã được client tự phát).

### `end`

```ts
{
  t: 'end';
  winner: string | null;
  stats: {
    id: string;
    name: string;
    kills: number;
    kit: string;      // id kit cuối trận
    damage: number;   // sát thương lên máu đã gây (đã trừ khiên, không tính damage vùng)
  }[];
}
```

### `pong` / `error`

```ts
{ t: 'pong'; t0: number }
{ t: 'error'; msg: string }
```

## 4. Cấu trúc dữ liệu trong snapshot

### `PlayerState`

| Trường | Ý nghĩa |
|---|---|
| `id` | id entity |
| `x, z` | vị trí |
| `vx, vz` | vận tốc |
| `yaw` | hướng nhìn (radian) |
| `hp, maxHp` | máu |
| `ack` | input `seq` cuối server đã xử lý |
| `kit` | id kit hiện tại |
| `atk` | chỉ số Công; damage kỹ năng là % của ATK |
| `cd[4]` | tick cooldown còn lại của 4 kỹ năng (bắt đầu từ pha active) |
| `atkCd` | tick cooldown đòn thường |
| `gcdTicks` | hồi chiêu chung còn lại |
| `cast` | cast đang chạy: `ability, slot (-1 = đánh thường), phase, ticks, elapsed, x/z (điểm chốt), dx/dz, targetId?, castId, pending[]` |
| `nextCastId` | bộ đếm castId |
| `shield, shieldTicks` | khiên tạm |
| `rootTicks, stunTicks` | định thân / choáng |
| `woundedTicks` | Bị Thương: hồi máu còn 50% |
| `slowTicks, slowPct` | tê liệt: % tốc chạy bị giảm |
| `evadeTicks, evadePct` | né đòn |
| `drTicks, drPct` | giảm sát thương nhận vào |
| `speedTicks, speedPct` | tăng tốc chạy |
| `combo, comboTicks` | nhịp đánh thường và bộ đếm reset combo |
| `ccCount, ccTick` | số lần khống chế liên tiếp trong cửa sổ 6s |
| `swapTicks, swapKit, swapCd` | đang đổi kit |
| `alive, kills` | trạng thái / số kill |
| `damageDealt` | tổng damage lên máu đã gây |
| `isBot?` | entity là bot server |

### `EffectState`

| Trường | Ý nghĩa |
|---|---|
| `id` | id effect |
| `kind` | `'projectile' \| 'burst' \| 'field'` |
| `owner` | id người tạo |
| `ability` | id kỹ năng/đánh thường tạo effect |
| `castId` | id lần cast; dùng để cap số lần trúng mỗi địch |
| `x, z, vx, vz` | vị trí; vận tốc projectile hoặc hướng cone/line |
| `radius` | bán kính hit / bán kính trận |
| `angle, length` | góc mở cone / chiều dài line |
| `damage, damageTo, damageRange` | damage gốc, damage tại khoảng cách `damageRange` (ramp) |
| `ttl, delay` | tick còn lại / tick trước khi nổ |
| `traveled, maxDistance` | projectile đã đi / tầm |
| `pierce, hitIds, maxPerTarget` | xuyên thấu, danh sách đã trúng, cap mỗi địch |
| `status[]` | status kèm: `kind, ticks, chance, amount, primaryOnly` |
| `statusTo, statusRange` | scale thời gian status theo khoảng cách |
| `field` | trận: `radius, interval, tickIn, damage, volleyEvery/In/Damage/Speed, beyond` |
| `cid?, slot, shape, primary?` | cid dự đoán, slot 0..3 (-1 = đánh thường), hình, mục tiêu chính |

### `LootItem`

```ts
{ id: number; kind: 'kit' | 'heal'; x: number; z: number; kit?: string; cd?: [number,number,number,number] }
```

### `HitEvent`

```ts
{
  x: number; z: number; amount: number;
  sx?: number; sz?: number;   // vị trí nguồn khi đòn thường trúng
  basic?: boolean;
  ability?: string;           // id kỹ năng gây damage
  kit?: string;               // id kit của người gây damage lúc trúng
  evaded?: boolean;           // đòn bị né (amount = 0)
}
```

### `ActionEvent`

```ts
{
  owner: string;              // id người thực hiện
  kind: 'basic' | 'cast';     // đòn thường | kỹ năng
  ability: string;            // id kỹ năng hoặc đánh thường
  slot?: Slot;                // 0..3, chỉ có khi kind = 'cast'
  x: number; z: number;       // vị trí lúc thực hiện
}
```

- Dùng để client phát animation và SFX cho hành động của người khác; `kind: 'basic'` gồm cả đòn trượt.

## 5. Ví dụ

Input:

```json
{"t":"input","seq":412,"mx":1,"mz":0,"ax":0.2,"az":0.98,"atk":1,"at":"p7","cs":2,"cx":12.4,"cz":-3.1,"ct":"p7","cc":55}
```

Snapshot rút gọn:

```json
{
  "t":"snapshot","tick":812,
  "players":[{"id":"p3","x":10,"z":4,"hp":900,"maxHp":1000,"atk":100,"ack":412,"kit":"thai_hu_kiem_tong","cd":[0,0,120,0],"atkCd":0,"gcdTicks":0,"cast":{"ability":"sword_flying_blade","slot":0,"phase":"windup","ticks":7,"elapsed":0},"alive":true,"kills":1}],
  "effects":[{"id":42,"kind":"projectile","ability":"sword_basic","castId":9,"owner":"p3","x":11,"z":4.5,"vx":18,"vz":0,"radius":1,"damage":100,"ttl":20,"delay":0,"traveled":2,"maxDistance":7,"cid":55,"slot":-1,"shape":"projectile"}],
  "loot":[],"rejected":[],
  "zone":{"radius":100,"damage":3,"nextAt":84},
  "alive":9,
  "hits":[{"x":12,"z":3,"amount":100,"sx":10,"sz":4,"basic":true,"ability":"sword_basic","kit":"thai_hu_kiem_tong"}],
  "kills":[],
  "actions":[]
}
```

## 6. Ghi chú tương thích

- Không có version/handshake; deploy client + server cùng lúc.
- `maxPayload` 4096 đủ cho input (~150–250 byte); snapshot là server → client nên không bị giới hạn này.
- Rate limit tính **mọi** message, kể cả `ping`.
- Nếu thêm field: ưu tiên optional để client cũ không vỡ; sửa `packages/protocol` trước.
