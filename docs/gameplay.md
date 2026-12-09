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

Mọi kit có 4 kỹ năng `Q/E/R/F` + đòn thường `LMB` + nội tại. `BasicDef.kind` (`projectile`/`melee`) hiện chỉ dùng cho animation/SFX; **đòn thường thực tế là hitscan auto-target** (xem mục 5).

### Hỏa Linh — mage

| | |
|---|---|
| HP | 1000 |
| Nội tại | **Bùng Nổ Xa**: damage +12% khi mục tiêu cách > 8m |
| Đòn thường | 60 damage, tầm 8m, cooldown 0.85s |

| Slot | Tên | Role | Cast | CD | Tầm | Hiệu ứng |
|---|---|---|---|---|---|---|
| Q | Hỏa Cầu | poke | direction | 3.5s | 13m | Projectile speed 22, 140 damage, radius 0.5 |
| E | Vòng Lửa | cc | point | 9s | 10m | AoE radius 3.5, 60 damage, root 1s |
| R | Kết Giới | defense | self | 12s | — | Khiên 200, 2s |
| F | Thiên Thạch | burst | point | 45s | 14m | AoE radius 5, 350 damage, delay 1s |

### Hắc Ảnh — assassin

| | |
|---|---|
| HP | 1150 |
| Nội tại | **Ám Sát**: mỗi kill giảm 30% cooldown còn lại của 4 kỹ năng |
| Đòn thường | 80 damage, tầm 2.5m, cooldown 0.71s |

| Slot | Tên | Role | Cast | CD | Tầm | Hiệu ứng |
|---|---|---|---|---|---|---|
| Q | Lướt | mobility | direction | 5s | 5m | Dash 5m, 150 damage, radius 2 |
| E | Phi Tiêu | burst | direction | 6s | 9m | Projectile speed 20, 120 damage, radius 0.5 |
| R | Tàng Hình | mobility | self | 14s | — | Stealth 2s, +20% tốc chạy |
| F | Ám Sát | burst | point | 50s | 3m | AoE radius 1.5, 250 damage; x2 nếu mục tiêu < 35% HP |

### Thiết Bích — tank

| | |
|---|---|
| HP | 1600 |
| Nội tại | **Kiên Cố**: tối đa 3 stack, mỗi stack +6% maxHp mục tiêu thành damage cho đòn thường kế tiếp; hết sau 8s |
| Đòn thường | 70 damage, tầm 3m, cooldown 1s |

| Slot | Tên | Role | Cast | CD | Tầm | Hiệu ứng |
|---|---|---|---|---|---|---|
| Q | Khiên | defense | self | 10s | — | Khiên 300, 3s |
| E | Dash Choáng | cc | direction | 8s | 6m | Dash 6m, 100 damage, radius 2, stun 0.6s |
| R | Móc | cc | direction | 12s | 8m | Projectile speed 45, 80 damage, radius 0.9, kéo mục tiêu |
| F | Thành Trì | defense | self | 55s | — | Dome 4s, giảm 40% damage nhận vào |

## 5. Đòn thường kiểu Liên Quân

- **Auto-target**: server ưu tiên `targetId` (lock) nếu còn sống, trong `basic.range + PLAYER_RADIUS`, có LoS; nếu không, chọn địch gần nhất thỏa điều kiện.
- **Hitscan**: damage áp ngay khi trúng; không có projectile để né. Client vẽ tracer từ hit event (`sx/sz/basic`).
- **Cooldown** vẫn set khi đánh hụt/không có mục tiêu.
- **Lock**: `Tab` / `Shift+Tab` xoay mục tiêu trong **30m**, có LoS, theo khoảng cách. Lock mất khi mục tiêu chết, stealth (biến mất khỏi snapshot), hoặc ra khỏi 30m. Lock chỉ ảnh hưởng đòn thường, không đổi hướng skill.
- **Vòng tầm**: giữ `LMB` hiện vòng vàng bán kính `basic.range` dưới chân; thả ẩn ở frame kế tiếp.
- **Auto-walk**: nếu target cách `range + 0.35m` đến `range + 4m`, nhân vật tự đi về phía target (đè WASD), vào tầm mới đánh. Root/stun thì không di chuyển.
- **LoS**: tường chặn target; auto-target bỏ qua mục tiêu sau tường.
- Tank: stack được tiêu khi đòn thường trúng, cộng damage theo maxHp mục tiêu.

## 6. Loot & đổi kit

- Đi trong bán kính **1.2m** để nhặt.
- Heal: +300 HP.
- Kit loot:
  - bắt đầu kênh **1 giây** (`swapTicks = TICK_RATE`);
  - nhận damage trong lúc kênh → hủy, kit rơi lại tại chỗ;
  - hoàn tất: đổi `kit`, `maxHp` theo kit mới, clamp HP, cooldown lấy từ kit rơi (`cd`), reset stack nếu kit mới không phải `stack_basic`.
- Bot **không nhặt loot**.

## 7. Bot

- Server-side brain, không phải client.
- 3 mức (khi đủ 11 bot): 3 easy (reaction 450ms, error 6°, aggression 0.3), 5 medium (350ms, 3.5°, 0.55), 3 hard (250ms, 1.8°, 0.8). Số bot ít hơn thì chia theo index.
- Phát hiện địch trong **55m**, có LoS, bỏ qua stealth.
- Giữ khoảng cách ưu tiên theo archetype (assassin áp sát, mage giữ xa, tank gần).
- Không thấy địch: converge về shrine.
- Ưu tiên cast: defense khi HP thấp → cc → burst → poke → mobility.
- Đòn thường dùng auto-target hitscan; aim chỉ để quay mặt.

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
- Trên: bán kính bo + đếm ngược, số người còn sống.
- Kill feed tối đa 6 dòng, giữ 6 giây (`Killer → Victim`; bot `Bot N`; zone `Vòng bo`).
- Damage number nổi tại điểm trúng; impact ring/shake; vignette khi HP < 25%; flash khi mình hạ người.
- F3 bật/tắt debug (fps, rtt, lag, pending, seq, số player trong snapshot/AOI).

## 10. Điều khiển

| Input | Hành động |
|---|---|
| `WASD` / mũi tên | Di chuyển |
| Chuột | Ngắm |
| Giữ `LMB` | Đòn thường + vòng tầm + auto-walk |
| `Q/E/R/F` | Kỹ năng |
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
- Player chết: overlay `ĐÃ CHẾT`, camera vẫn theo vị trí; trận tiếp tục cho tới khi còn 1 người.
- `?cam`, `?lag`, `?fps=uncapped` chỉ có tác dụng ở DEV (xem development).
