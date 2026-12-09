# Gameplay

## 1. Vòng đời trận

```mermaid
stateDiagram-v2
  [*] --> Lobby
  Lobby --> Live: đếm ngược 5s
  Live --> Ended: còn ≤1 người sống
  Ended --> Lobby: sau 10s
```

- **Lobby**: người vào phòng; 5 giây sau khi có người đầu tiên (hoặc sau trận trước) trận bắt đầu. Chọn kit trong lobby.
- Người vào khi trận đang chạy được đưa vào hàng chờ; trận kế tiếp mới tham gia.
- **Live**: spawn ngẫu nhiên trên vòng bán kính **110m**, không có máy bay/nhảy dù. Bot lấp đủ **12 slot**.
- **Ended**: còn ≤1 người sống; hiện overlay kết quả 10 giây rồi về lobby.

## 2. Bản đồ

- Kích thước **250 × 250m**, giới hạn biên trừ `PLAYER_RADIUS`.
- Trung tâm: **shrine 25×25** có 4 cửa.
- Các khu: Làng (CQC dày), Cảng (container), Mỏ (hành lang/choke), Trạm (tường), Rừng (thân cây), Đồi (đá), lane cover rải rác.
- Spawn người/bot: vòng 12 điểm bán kính 110.
- **Kit loot cố định**: 2 Hỏa Linh, 2 Hắc Ảnh (không có loot Thiết Bích — chỉ chọn khi vào trận).
- **Heal loot**: 12 điểm; hồi **+300 HP**, không vượt max.

## 3. Vòng bo

| Thời điểm | Bán kính | Damage/giây |
|---|---|---|
| 0:00 | 125m | 0 |
| 0:45 | 100m | 3 |
| 2:30 | 55m | 6 |
| 4:00 | 28m | 12 |
| 5:30 | 12m | 25 |
| 6:00 | 0m | 50 (sudden death) |

- Damage áp mỗi tick cho người ngoài bán kính: `damage × TICK_DT`.
- Zone chip < 5 damage không tạo hit number/âm thanh.

## 4. Kit

Mọi kit có 4 kỹ năng `Q/E/R/F` + đòn thường `LMB`/`Space` + nội tại. `BasicDef.kind` (`projectile`/`melee`) hiện chỉ dùng cho animation/SFX; **đòn thường thực tế là hitscan auto-target** (xem mục 5).

### Hỏa Linh — mage

| | |
|---|---|
| HP | 1000 |
| Nội tại | **Bùng Nổ Xa**: damage +12% khi mục tiêu cách > 8m. Đòn thường gây **Bỏng**; Thiên Thạch +40 damage mỗi stack Bỏng |
| Đòn thường | 60 damage, tầm 8m, cooldown 0.85s; nổ lan 40% sát thương trong 2.2m; gây **1 Bỏng** |

| Slot | Tên | Role | Cast | CD | Tầm | Hiệu ứng |
|---|---|---|---|---|---|---|
| Q | Hỏa Cầu | poke | direction | 3.5s | 13m | Projectile speed 22, 140 damage, radius 0.5; gây **2 Bỏng** |
| E | Vòng Lửa | cc | point | 9s | 10m | AoE radius 3.5, 60 damage, root 1s; gây **1 Bỏng** sau sát thương |
| R | Kết Giới | defense | self | 12s | — | Khiên 200, 2s |
| F | Thiên Thạch | burst | point | 45s | 14m | AoE radius 5, 350 damage + **40 mỗi stack Bỏng**, delay 1s, xóa Bỏng |

### Hắc Ảnh — assassin

| | |
|---|---|
| HP | 1150 |
| Nội tại | **Ám Sát**: mỗi kill giảm 30% cooldown còn lại của 4 kỹ năng. Q/E gây **Dấu**; đòn thường/F +25% lên mục tiêu bị Dấu của mình |
| Đòn thường | 80 damage, tầm 2.5m, cooldown 0.71s; +30% nếu mục tiêu dưới 35% HP; +25% lên mục tiêu bị Dấu của mình (xóa Dấu) |

| Slot | Tên | Role | Cast | CD | Tầm | Hiệu ứng |
|---|---|---|---|---|---|---|
| Q | Lướt | mobility | direction | 5s | 5m | Dash 5m, 150 damage, radius 2; gây **Dấu** lên mục tiêu trúng đòn |
| E | Phi Tiêu | burst | direction | 6s | 9m | Projectile speed 20, 120 damage, radius 0.5; gây **Dấu** |
| R | Tàng Hình | mobility | self | 14s | — | Stealth 2s, +20% tốc chạy |
| F | Ám Sát | burst | point | 50s | 3m | AoE radius 1.5, 250 damage; x2 nếu mục tiêu < 35% HP; +25% lên mục tiêu bị Dấu của mình (xóa Dấu) |

### Thiết Bích — tank

| | |
|---|---|
| HP | 1600 |
| Nội tại | **Kiên Cố**: tối đa 3 stack, mỗi stack +6% maxHp mục tiêu thành damage cho đòn thường kế tiếp; hết sau 8s. Móc gây **Suy Yếu** +15% damage nhận vào |
| Đòn thường | 70 damage, tầm 3m, cooldown 1s; +25% khi đang có khiên |

| Slot | Tên | Role | Cast | CD | Tầm | Hiệu ứng |
|---|---|---|---|---|---|---|
| Q | Khiên | defense | self | 10s | — | Khiên 300, 3s |
| E | Dash Choáng | cc | direction | 8s | 6m | Dash 6m, 100 damage, radius 2, stun 0.6s |
| R | Móc | cc | direction | 12s | 8m | Projectile speed 45, 80 damage, radius 0.9; kéo mục tiêu và gây **Suy Yếu** 3s |
| F | Thành Trì | defense | self | 55s | — | Dome 4s, giảm 40% damage nhận vào |

### Trạng thái

| Trạng thái | Nguồn | Thời gian | Hiệu ứng |
|---|---|---|---|
| **Bỏng** | Hỏa Linh: đòn thường 1, Q 2, E 1 sau damage | 3s, làm mới mỗi lần gây | Tối đa **3 stack**; **8 DPS/stack** (mỗi tick < 5 nên không có damage number); F +**40 damage/stack** rồi xóa Bỏng |
| **Dấu** | Hắc Ảnh: Q trúng đòn, E trúng đích | 3s | Đòn thường và F của **cùng assassin** gây **+25%** lên mục tiêu rồi xóa Dấu |
| **Suy Yếu** | Thiết Bích: R móc trúng | 3s, làm mới mỗi lần móc | Mục tiêu nhận **+15% damage từ mọi nguồn** |

- Trạng thái áp sau damage của đòn/chiêu gây ra nó; hết hạn hoặc mục tiêu chết thì xóa.
- Bỏng/Suy Yếu cộng dồn với dome, khiên và các multiplier khác; Dấu chỉ có một chủ sở hữu tại một thời điểm (người gây Dấu mới nhất).
- Bỏng tick sau `stepEffects` mỗi tick; damage tính cho `burnOwner` (người gây stack gần nhất).

## 5. Đòn thường kiểu Liên Quân

- **Hướng nhân vật**: không xoay theo chuột; xoay theo hướng di chuyển, hoặc hướng đánh/cast khi đang ra đòn.
- **Auto-target**: server ưu tiên `targetId` (lock) nếu còn sống, trong `basic.range + PLAYER_RADIUS`, có LoS; nếu không, chọn địch gần nhất thỏa điều kiện.
- **Hitscan**: damage áp ngay khi trúng; không có projectile để né. Client vẽ hiệu ứng đánh/trúng theo kit từ hit event (`sx/sz/basic/kit`).
- **Cooldown** vẫn set khi đánh hụt/không có mục tiêu.
- **Lock**: `Tab` / `Shift+Tab` xoay mục tiêu trong **30m**, có LoS, theo khoảng cách. Lock mất khi mục tiêu chết, stealth (biến mất khỏi snapshot), hoặc ra khỏi 30m. Lock chỉ ảnh hưởng đòn thường, không đổi hướng skill.
- **Vòng tầm**: giữ `LMB` hoặc `Space` hiện vòng vàng bán kính `basic.range` dưới chân; thả ẩn ở frame kế tiếp.
- **Auto-walk**: nếu target cách `range + 0.35m` đến `range + 4m`, nhân vật tự đi về phía target (đè WASD), vào tầm mới đánh. Root/stun thì không di chuyển.
- **LoS**: tường chặn target; auto-target bỏ qua mục tiêu sau tường.
- Tank: stack được tiêu khi đòn thường trúng, cộng damage theo maxHp mục tiêu.
- Trạng thái không đổi hướng nhân vật hay auto-target; chúng chỉ nhân damage/áp damage theo tick (xem bảng trạng thái ở mục 4).

## 6. Loot & đổi kit

- Loot nằm trên bản đồ; phải đứng trong bán kính **1.2m**.
- **Heal**: tự động nhặt khi HP dưới tối đa, hồi **+300 HP** (không vượt max). Đứng đầy máu thì không nhặt.
- **Kit loot**: không tự nhặt — bấm `V` khi đứng trong **1.2m** và không đang đổi kit; chọn kit gần nhất trong tầm.
  - bắt đầu kênh **1 giây** (`swapTicks = TICK_RATE`);
  - nhận damage trong lúc kênh → hủy, kit rơi lại tại chỗ;
  - hoàn tất: đổi `kit`, `maxHp` theo kit mới, clamp HP, cooldown lấy từ kit rơi (`cd`), reset stack nếu kit mới không phải `stack_basic`;
  - kit cũ rơi tại vị trí người chơi kèm cooldown còn lại của kit cũ; nếu kit mới trùng kit cũ thì không tạo thêm loot.
- Bot **không nhặt loot**.

## 7. Bot

- Server-side brain, không phải client.
- 3 mức (khi đủ 11 bot): 3 easy (reaction 450ms, error 6°, aggression 0.3), 5 medium (350ms, 3.5°, 0.55), 3 hard (250ms, 1.8°, 0.8). Số bot ít hơn thì chia theo index.
- Phát hiện địch trong **55m**, có LoS, bỏ qua stealth.
- **A\* grid 2m** + path cache cho di chuyển xa/bị chắn, zone và retreat; có path smoothing và tránh kẹt tường.
- Giữ khoảng cách ưu tiên theo archetype (assassin áp sát, mage giữ xa, tank gần).
- Không thấy địch: converge về shrine.
- Ưu tiên cast: defense khi HP thấp → cc → burst → poke → mobility; projectile/AoE có **lead** theo velocity mục tiêu.
- HP < 35%: retreat latch, ưu tiên defense/stealth, dash hướng ra xa thay vì lao vào.
- Đòn thường dùng auto-target hitscan; facing hiện theo movement/attack, không theo aim.

## 8. Phòng tập local

Mở `http://localhost:5173/?practice`.

- Chạy sim hoàn toàn trong browser (không WebSocket), player id `you` tại `(0,0)`.
- 3 dummy: Hỏa Linh `(0,4.5)`, Hắc Ảnh `(4.2,-2)`, Thiết Bích `(-4.2,-2)`.
- Dummy chết → respawn sau **1 giây** tại chỗ, đầy máu.
- Không zone, không loot, không kết thúc trận; dummy không đánh nên player không nhận damage.
- Panel bên phải:
  - đổi kit (Hỏa Linh/Hắc Ảnh/Thiết Bích);
  - máu dummy 1000 / 2000 / 5000;
  - `Reset CD` (`T`), `Hồi máu` (`H`), `Hồi dummy` (`G`);
  - **DPS 5s**, tổng damage, số đòn, log 6 hit gần nhất (`đánh thường` / `chiêu` + số).
- Đòn thường, lock `Tab`, vòng tầm, auto-walk hoạt động như online.

## 9. HUD

- Đáy: emblem + tên kit, thanh HP, 5 slot `LMB/Q/E/R/F` (icon, role dot), cooldown sweep + giây, badge stack, thanh đổi kit.
- Hover slot để xem tên, role, kiểu cast, tầm, cooldown và mô tả kỹ năng; hover emblem/tên kit để xem nội tại.
- Minimap góc trái dưới (chỉ online): box bản đồ, vòng bo, bản thân + hướng nhìn, địch và kit loot theo màu kit.
- Cảnh báo `NGOÀI VÒNG BO` khi còn sống và đứng ngoài bán kính bo (chỉ online).
- Trên: bán kính bo + đếm ngược, số người còn sống.
- Kill feed tối đa 6 dòng, giữ 6 giây (`Killer → Victim`; bot `Bot N`; zone `Vòng bo`).
- Status ring dưới chân: cam = Bỏng, tím = Dấu, vàng = Suy Yếu.
- Damage number nổi tại điểm trúng; impact ring/shake; vignette khi HP < 25%; flash khi mình hạ người.
- F3 bật/tắt debug (fps, rtt, lag, pending, seq, số player trong snapshot/AOI, calls/tris).

## 10. Điều khiển

| Input | Hành động |
|---|---|
| `WASD` / mũi tên | Di chuyển |
| Chuột | Ngắm |
| Giữ `LMB` hoặc `Space` | Đòn thường + vòng tầm + auto-walk |
| `Q/E/R/F` | Kỹ năng (giữ để xem tầm, thả để dùng) |
| `V` | Nhặt kit gần đó (trong 1.2m) |
| Hover slot / tên kit | Xem mô tả kỹ năng / nội tại |
| `Tab` / `Shift+Tab` | Khóa mục tiêu |
| `M` | Mute |
| `F3` | Debug HUD |
| `T/H/G` | Chỉ phòng tập |

## 11. Edge case đáng biết

- Damage < 5 không tạo hit number; zone chip không có number/âm thanh.
- Damage number là lượng **trước khiên**; khiên hấp thụ trước HP.
- Dome giảm damage nhận vào; execute x2 khi HP mục tiêu dưới ngưỡng.
- Stealth ẩn khỏi snapshot người khác; khi hết stealth sẽ xuất hiện lại nếu trong AOI.
- Swap bị hủy bởi bất kỳ damage > 0.
- Burn tick < 5 damage nên không có damage number; trạng thái thể hiện qua status ring.
- Hai người chơi bị đẩy tối thiểu 1.6m khi chồng body; hook pull vẫn có thể kéo mục tiêu vào sát.
- Đòn thường/F của assassin chỉ nhận +25% từ Mark do chính assassin đó gây; Mark người khác không bị tiêu.
- Status hết hạn hoặc mục tiêu chết sẽ bị xóa; Sunder áp sau dome, trước khiên.
- Player chết: overlay `ĐÃ CHẾT`, camera vẫn theo vị trí; trận tiếp tục cho tới khi còn 1 người.
- `?cam`, `?lag`, `?fps=uncapped` chỉ có tác dụng ở DEV (xem development).
