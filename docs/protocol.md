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
  cs?: number;      // cast slot 0..3 (Q/E/R/F)
  cx?: number;      // điểm cast X
  cz?: number;      // điểm cast Z
  cc?: number;      // cast cid để hồi đáp rejected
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
  players: PlayerState[];      // đã lọc AOI + stealth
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

- `players` luôn chứa chính người nhận; người khác chỉ khi trong **72m** và không stealth.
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
| `cd[4]` | tick cooldown còn lại Q/E/R/F |
| `atkCd` | tick cooldown đòn thường |
| `shield, shieldTicks` | khiên tạm |
| `rootTicks, stunTicks` | khống chế |
| `stealthTicks` | tàng hình |
| `stacks, stackTicks` | stack nội tại tank |
| `burnStacks, burnTicks, burnOwner` | Bỏng: số stack (0–3), tick còn lại, id người nhận credit damage tick |
| `markTicks, markOwner` | Dấu: tick còn lại và id assassin đã gây Dấu |
| `sunderTicks` | Suy Yếu: tick còn lại, mục tiêu nhận +15% damage |
| `domeTicks, domeReduction` | dome giảm damage |
| `swapTicks, swapKit, swapCd` | đang đổi kit |
| `alive, kills` | trạng thái / số kill |
| `isBot?` | entity là bot server |

### `EffectState`

| Trường | Ý nghĩa |
|---|---|
| `id` | id effect |
| `kind` | `'projectile' \| 'aoe'` |
| `owner` | id người tạo |
| `x, z, vx, vz` | vị trí/vận tốc |
| `radius` | bán kính |
| `damage` | damage |
| `ttl` | tick còn lại |
| `delay` | tick trước khi AoE nổ |
| `root` | giây root |
| `traveled, maxDistance` | projectile đã đi / tầm |
| `cid?` | cid dự đoán |
| `slot?` | slot 0..3 của chiêu tạo ra effect (VFX theo kit) |
| `kit?` | kit của người cast lúc tạo effect (VFX theo kit) |
| `execute?` | ngưỡng HP để double damage |
| `stun` | giây stun |
| `pull?` | kéo mục tiêu |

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
  kit?: string;               // id kit của người gây damage lúc trúng
}
```

### `ActionEvent`

```ts
{
  owner: string;              // id người thực hiện
  kind: 'basic' | 'cast';     // đòn thường | kỹ năng
  slot?: Slot;                // 0..3, chỉ có khi kind = 'cast'
  x: number; z: number;       // vị trí lúc thực hiện
}
```

- Dùng để client phát animation và SFX cho hành động của người khác; `kind: 'basic'` gồm cả đòn trượt.

## 5. Ví dụ

Input:

```json
{"t":"input","seq":412,"mx":1,"mz":0,"ax":0.2,"az":0.98,"atk":1,"at":"p7","cs":2,"cx":12.4,"cz":-3.1,"cc":55}
```

Snapshot rút gọn:

```json
{
  "t":"snapshot","tick":812,
  "players":[{"id":"p3","x":10,"z":4,"hp":900,"maxHp":1000,"ack":412,"kit":"hoa_linh","cd":[0,0,120,0],"atkCd":0,"alive":true,"kills":1}],
  "effects":[{"id":42,"kind":"projectile","owner":"p3","x":11,"z":4.5,"vx":18,"vz":0,"radius":0.4,"damage":60,"ttl":20,"delay":0,"root":0,"traveled":2,"maxDistance":8,"cid":55,"slot":0,"kit":"hoa_linh","stun":0}],
  "loot":[],"rejected":[],
  "zone":{"radius":100,"damage":3,"nextAt":84},
  "alive":9,
  "hits":[{"x":12,"z":3,"amount":60,"sx":10,"sz":4,"basic":true,"kit":"hoa_linh"}],
  "kills":[],
  "actions":[]
}
```

## 6. Ghi chú tương thích

- Không có version/handshake; deploy client + server cùng lúc.
- `maxPayload` 4096 đủ cho input (~150–250 byte); snapshot là server → client nên không bị giới hạn này.
- Rate limit tính **mọi** message, kể cả `ping`.
- Nếu thêm field: ưu tiên optional để client cũ không vỡ; sửa `packages/protocol` trước.
