# Gameplay

## 1. Vòng đời trận

```mermaid
stateDiagram-v2
  [*] --> Lobby
  Lobby --> Live: đếm ngược 5s
  Live --> Ended: còn ≤1 người sống
  Ended --> Lobby: sau 10s
```

- **Lobby**: người vào phòng; 5 giây sau khi có người đầu tiên (hoặc sau trận trước) trận bắt đầu. Mọi người vào trận **tay không**; không chọn kit.
- Người vào khi trận đang chạy được đưa vào hàng chờ; trận kế tiếp mới tham gia.
- **Live**: spawn ngẫu nhiên trên vòng bán kính **110m**. Bot lấp đủ **20 slot**; bot hiện cũng vào trận tay không (Đợt 3 sẽ cho bot nhặt vũ khí).
- **Ended**: còn ≤1 người sống; hiện overlay kết quả 10 giây rồi về lobby.

## 2. Bản đồ

- Kích thước **250 × 250m**, giới hạn biên trừ `PLAYER_RADIUS`.
- Trung tâm: **shrine 25×25** có 4 cửa.
- Các khu: Làng (CQC dày), Cảng (container), Mỏ (hành lang/choke), Trạm (tường), Rừng (thân cây), Đồi (đá), lane cover rải rác.
- Spawn người/bot: vòng 12 điểm bán kính 110.
- **Kit loot cố định**: 2 Thái Hư Kiếm Tông, 2 Hám Sơn Chùy Môn, 2 Xích Diễm Long Bang.
- **Heal loot**: 12 điểm; hồi **+300 HP**, không vượt max; bị **Bị Thương** thì chỉ nhận 50%.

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

## 4. Quy tắc chiến đấu

### Chỉ số

- Mọi kit có **ATK = 100**. Sát thương kỹ năng là % của ATK, ghi trong bảng.
- HP và tốc chạy riêng từng kit; đơn vị mét/giây.

### Một lần cast

Mọi đòn (kể cả đánh thường) chạy theo timeline 3 pha:

| Pha | Hành vi |
|---|---|
| `windup` | Khóa di chuyển và hành động. **Bị choáng thì hủy cast**, không mất hồi chiêu. Có vòng cảnh báo mảnh, mờ dưới đất. |
| `active` | Gây sát thương theo các mốc `at` trong timeline. Mặc định khóa di chuyển; kỹ năng có `activeSpeed`/`travel` thì di chuyển được. |
| `recovery` | Đánh thường chỉ khóa di chuyển trong windup + active; vào recovery thì di chuyển được và cắt phần thu đòn. Kỹ năng bị di chuyển hủy phần còn lại (trừ kỹ năng `keepRecovery`). |

- **Hồi chiêu chung (GCD) 0,3s** sau khi bất kỳ đòn nào vào pha active.
- **Cooldown tính từ đầu pha active**, không phải lúc bấm.
- Cần mục tiêu: ngoài tầm thì nhân vật tự chạy tới rồi cast. Kỹ năng điểm lấy vị trí mục tiêu tại lúc bắt đầu windup.
- Kỹ năng `target` (Hỏa Xà Triền Thân) khóa mục tiêu đang chọn; trượt nếu mục tiêu chết/ra khỏi tầm trước khi trúng.

### Vùng trúng

| Hình | Cách tính |
|---|---|
| `circle` | Khoảng cách tới tâm ≤ bán kính + `PLAYER_RADIUS` |
| `cone` | Trong bán kính và trong góc mở (độ) quanh hướng cast |
| `line` | Khoảng cách tới đoạn thẳng ≤ nửa chiều rộng + `PLAYER_RADIUS`; xuyên mọi địch |
| `projectile` | Quét đoạn đường bay mỗi tick; xuyên nếu `pierce`; mỗi địch trúng 1 lần mỗi viên |
| `self` | Hình tròn quanh người cast, lấy vị trí hiện tại |

Ramp theo khoảng cách: `giá trị = base + (đích − base) × min(d / range, 1)`.

### Hiệu ứng trạng thái

| Trạng thái | Tác dụng |
|---|---|
| **Choáng** (`stun`) | Không di chuyển, không đánh, không cast; hủy windup/recovery, hủy active của kỹ năng channel |
| **Định thân** (`root`) | Không di chuyển, vẫn đánh và cast được |
| **Bị thương** (`wounded`) | Mọi hồi máu chỉ còn 50% |
| **Tê liệt** (`slow`) | Giảm % tốc chạy trong thời gian |

- **Khống chế lặp lại**: nếu một choáng/định thân mới rơi vào cùng mục tiêu trong **6s** kể từ lần trước, thời gian giảm 50% mỗi lần (1s → 0,5s → 0,25s…), tối thiểu 0,15s.
- **Né** (`evade`): roll theo % né; đòn trượt hoàn toàn, hiện chữ "NÉ".
- Thứ tự phòng thủ khi nhận đòn: né → giảm sát thương (`DR`) → khiên hấp thụ → HP.


### Đánh thường — combo vũ khí

Đánh thường **không phải skill**: không hồi chiêu, không GCD. Mỗi lần bấm ra một đòn; giữ nút thì combo 4 nhịp tự lặp: **3 nhịp đầu rất nhanh**, **nhịp 4 tụ lực** rồi tung đòn nặng; bấm sớm trong 0,25s được nhớ để nối nhịp sau. Ngừng 1s thì về nhịp 1. Khóa di chuyển trong windup + active (rất ngắn ở 3 nhịp nhanh, dài hơn ở nhịp tụ lực); sau khi trúng, recovery có thể bị cắt bằng cách di chuyển, nhưng nhịp sau không bao giờ bắt đầu sớm hơn **chu kỳ** của nhịp trước nên không có nhịp nhanh hơn khi di chuyển. Đánh thường cần mục tiêu còn sống, trong tầm và nhìn thấy; không có thì nút không làm gì, còn khi có thì tự quay mặt về địch gần nhất trong tầm. Ba nhịp nhanh có windup 0,05–0,07s, active 0,04–0,05s; nhịp cuối tụ lực 0,30–0,36s, active 0,06–0,07s.

| Vũ khí | Tầm | 3 nhịp nhanh | Nhịp cuối | Sát thương nhịp 1–4 (% ATK) |
|---|---|---|---|---|
| Tay không | 2,5m | 0,24s | 0,70s (tụ lực 0,30s) | 13 / 13 / 16 / 48 |
| Kiếm | 11m | 0,26s | 0,72s (tụ lực 0,32s) | 24 / 24 / 27 / 85 |
| Song chùy | 3,7m | 0,30s | 0,80s (tụ lực 0,36s) | 30 / 30 / 36 / 90 |
| Hỏa chưởng | 5m | 0,26s | 0,70s (tụ lực 0,30s) | 26 / 26 / 32 / 78 |

Tay không: chỉ có combo, không có skill; HP 1000, ATK 100, tốc 5,2.

**Nhặt vũ khí**: vào trận tay không. Lại gần vũ khí dưới đất (≤1,2m), bấm `V`/nút nhặt; nhân vật dừng 1s rồi nhận cả bộ skill + animation set của vũ khí. Vũ khí cũ rơi tại chỗ; **HP giữ nguyên tỉ lệ %**, hồi chiêu của từng vũ khí được lưu trên món đồ và không bị làm mới khi nhặt lại. Đổi qua đổi lại không reset cooldown.

## 5. Ba bộ kỹ năng

Mỗi bộ: **đánh thường `LMB`/`Space`** + 4 kỹ năng phím **1–4** (nút tròn trên mobile). Không có nội tại.

### 5.1 Thái Hư Kiếm Tông — kiếm, đánh xa

Màu lam `#3AA8FF` / trắng `#EAF6FF`. **HP 1000 · ATK 100 · tốc 5**.

| | Tên | Hình | Tầm | Hồi | Sát thương | Timeline (W/A/R) | Ghi chú |
|---|---|---|---|---|---|---|---|
| LMB | Lưu Vân Kiếm | projectile r1 | 11m | 0,26s ×3 / 0,72s | 24/24/27/85% | 0,05/0,04/0,17 ×3; 0,32/0,06/0,34 | 3 nhịp nhanh phóng kiếm khí; nhịp cuối tụ lực, kiếm khí r1,5 nhanh hơn |
| 1 | Kinh Hồng Phi Kiếm | circle r2 | 12m | 12s | 180% | 0,4/0,35/0,3 | 30% choáng 1s; trúng ở 0,3s active |
| 2 | Lưỡng Nghi Chấn | circle r3 | 11m | 10s | 2×110% | 0,5/0,5/0,35 | Hai đợt tại 0s và 0,4s; mỗi đợt 25% choáng 1s |
| 3 | Thái Hư Hộ Thể | self | — | 20s | — | 0,15/5/0,15 | Khiên 25% HP tối đa trong 5s; không khóa hành động |
| 4 | Nhất Kiếm Quán Hồng | line dài 14, rộng 1,5 | 14m | 15s | 150%→260% | 0,6/0,25/0,4 | Lao 14m xuyên mọi địch; choáng 0,5→1,5s theo `d/14` |

### 5.2 Hám Sơn Chùy Môn — song chùy, chống chịu

Màu vàng `#F2B632` / đỏ đất `#B5482A`. **HP 1300 · ATK 100 · tốc 5**.

| | Tên | Hình | Tầm | Hồi | Sát thương | Timeline (W/A/R) | Ghi chú |
|---|---|---|---|---|---|---|---|
| LMB | Khai Sơn Chùy | cone 90° r3,7 | 3,7m | 0,30s ×3 / 0,80s | 30/30/36/90% | 0,07/0,05/0,18 ×3; 0,36/0,07/0,37 | 3 nhịp nhanh; nhịp cuối tụ lực, quét 110° r4,2; ngừng 1s về nhịp 1 |
| 1 | Lôi Đình Giáng Thế | circle r2 | 11m | 9s | 170% | 0,2/0,5/0,35 | Nhảy parabol 11m; giơ 2 chùy trước mặt khi bay, nện xuống-trước khi tiếp đất; định thân mục tiêu chính 1s |
| 2 | Cuồng Phong Loạn Vũ | circle r3,5 quanh thân | — | 12s | 6×50% | 0,2/3/0,4 | Hai chùy chĩa thẳng trước mặt khi xoay 720°/s; mỗi 0,5s; di chuyển 60% tốc; choáng thì ngắt |
| 3 | Bất Hoại Kim Thân | self | — | 20s | — | 0,3/6/0,1 | Giảm 35% sát thương nhận 6s + hồi ngay 10% HP; không khóa hành động |
| 4 | Chấn Thiên Hống | circle r5 quanh thân | — | 25s | 150% | 0,5/0,3/0,4 | Bị Thương 4s |

- **Vòng hiển thị**: tầm đánh, tầm kỹ năng, ngắm/khóa, trạng thái dưới chân và vành sân lửa dùng nét mảnh, mờ, alpha thấp; vòng bo vẫn giữ nguyên.

### 5.3 Xích Diễm Long Bang — hỏa chưởng, linh hoạt

Màu cam `#FF6A1F` / đỏ `#D7261E`. **HP 1100 · ATK 100 · tốc 5,3**.

| | Tên | Hình | Tầm | Hồi | Sát thương | Timeline (W/A/R) | Ghi chú |
|---|---|---|---|---|---|---|---|
| LMB | Liệt Diễm Chưởng | cone 70° r5 | 5m | 0,26s ×3 / 0,70s | 26/26/32/78% | 0,05/0,04/0,17 ×3; 0,30/0,06/0,34 | 3 nhịp nhanh; nhịp cuối tụ lực, chưởng lửa 80° r5,5 |
| 1 | Ngũ Long Phá Không | 5 projectile, xòe 60° | 11m | 9s | 70%/rồng | 0,45/0,5/0,35 | Xuyên thấu; tối đa 3 rồng mỗi địch; chậm 30% 1,5s |
| 2 | Hỏa Xà Triền Thân | target r0,9 | 9m | 14s | 120% | 0,3/0,2/0,3 | Định thân 2s + chậm 30% 2s |
| 3 | Túy Ảnh Mê Tung | self | — | 18s | — | 0,4/8/0 | +30% tốc và +35% né trong 8s; không khóa hành động |
| 4 | Phần Địa Hỏa Trận | circle r3,2 (field) | 10m | 16s | 35%/0,5s | 0,6/0,3/0,3 | Trận sống 5s; mỗi 1s bắn hỏa cầu 60% vào địch gần nhất trong 3m ngoài vành |

## 6. Cân bằng

Mục tiêu: trận 1v1 kéo dài **8–15s**, mỗi cặp thắng **45–55%**.

- DPS đánh thường trên giấy (tính cả nhịp tụ lực): Kiếm ~107, Chùy ~109, Hỏa ~110 (kiếm thấp vì đánh xa); tay không ~63.
- Hỏa có trần sát thương cao nhất khi địch đứng trong trận lửa; giảm trận còn 35%/nhịp nếu thắng quá nhiều.
- Chùy yếu khi bị thả diều; giảm hồi Lôi Đình Giáng Thế còn 9s nếu thua nhiều.
- Kiếm khó áp sát; giảm tầm đánh thường còn 7 nếu cần.
- Chỉnh **một** thông số mỗi lần, không quá 10%, rồi chạy lại `npm run balance` (200 trận/cặp).

## 7. Điều khiển

| Hành động | PC | Mobile |
|---|---|---|
| Di chuyển | `WASD` / phím mũi tên | joystick ảo |
| Đánh thường | `LMB` / `Space` | nút tròn lớn |
| Kỹ năng 1–4 | `1` `2` `3` `4` | 4 nút tròn |
| Khóa mục tiêu | `Tab` / `Shift+Tab` | chạm mục tiêu |
| Nhặt / đổi vũ khí | `V` | nút nhặt |
| Tắt âm | `M` | — |

## 8. Phòng tập / debug

Mở `?practice`:

- Chọn kit, chỉnh máu dummy, hồi máu, hồi dummy.
- `T`: bật/tắt vô hạn hồi chiêu.
- `B`: hiện vùng trúng (hình nón/đường tròn/đường thẳng) của kỹ năng đang ngắm và cast đang chạy.
- `H`: hồi đầy máu; `G`: hồi dummy.
- `?practice&bench`: 20 dummy để đo FPS.
- Panel hiện DPS 5s, tổng sát thương, số đòn, pha cast hiện tại.
