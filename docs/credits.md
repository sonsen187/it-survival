# Credit & giấy phép

## Asset nhân vật

Toàn bộ asset nhân vật/ animation lấy từ các pack **CC0 1.0 Universal** của Quaternius (Public Domain, không bắt buộc ghi công; credit để cảm ơn tác giả).

| Pack | Dùng cho | Nguồn |
|---|---|---|
| **Universal Base Characters — Standard** | Body nam, tóc | <https://quaternius.itch.io/universal-base-characters> |
| **Universal Animation Library 1 — Standard** | Idle/chạy/đánh/kiếm/chết/nhặt | <https://quaternius.com/packs/universalanimationlibrary.html> |
| **Universal Animation Library 2 — Standard** | Clip bổ sung (kiếm, trạng thái) | <https://quaternius.com/packs/universalanimationlibrary2.html> |
| **Modular Character Outfits: Fantasy — Standard** | Tunic, quần, boot, tóc | <https://quaternius.itch.io/modular-character-outfits-fantasy> |

**File trong repo:**

- `apps/client/public/models/wuxia_male.glb` — model nam đã ghép + tối ưu (13.020 verts, 65 bone, 10 material, WebP 512).
- `apps/client/public/models/wuxia_anims.glb` — 23 clip animation trên cùng skeleton.

Hai clip `Kick_Side` / `Kick_Spin` do repo tự author trong Blender, không lấy từ pack.

**Pipeline tái tạo:** `scripts/build-wuxia-character.py`, `scripts/build-wuxia-animations.py`, `scripts/render-wuxia-character.py`, `scripts/optimize-wuxia.mjs`. Các script cần asset pack gốc (không commit) và Blender 4.2.x.

## Công cụ

| Công cụ | Giấy phép | Dùng cho |
|---|---|---|
| [Blender](https://www.blender.org/) | GPL-3.0 | Ghép model, author clip, export GLB/render (không phân phối kèm) |

## Thư viện

| Thư viện | Giấy phép | Dùng cho |
|---|---|---|
| [Three.js](https://threejs.org/) | MIT | Render 3D |
| [ws](https://github.com/websockets/ws) | MIT | WebSocket server |
| [Vite](https://vitejs.dev/) | MIT | Dev server/build |
| [TypeScript](https://www.typescriptlang.org/) | Apache-2.0 | Ngôn ngữ |
| [tsx](https://github.com/privatenumber/tsx) | MIT | Chạy TS server |
| [gltf-transform](https://gltf-transform.dev/) | MIT | Tối ưu GLB |
| [sharp](https://sharp.pixelplumbing.com/) | Apache-2.0 | Nén texture WebP |

Các `@types/*` đi kèm giấy phép tương ứng của DefinitelyTyped (MIT/Apache-2.0).

## Nội dung tự làm

- **Icon/HUD**: SVG vẽ tay trong `apps/client/src/icons.ts`, không dùng icon pack bên ngoài.
- **SFX**: tổng hợp WebAudio trong `apps/client/src/audio.ts`; không có file âm thanh/sample.
- **VFX**: texture sinh bằng canvas + particle trong `apps/client/src/vfx.ts`.
- **Animation đá**: `Kick_Side`, `Kick_Spin` author bằng Blender.
- **Map/kit/bot/gameplay**: thiết kế và code trong repo.
- **Font**: dùng font hệ thống (`ui-monospace`, `system-ui`), không tải font ngoài.

## Giấy phép code

Repo **chưa có giấy phép cho phần code** (chưa chọn MIT/GPL/…). Nếu muốn public theo một giấy phép cụ thể, thêm file `LICENSE` ở root. Asset CC0 và thư viện bên thứ ba giữ giấy phép riêng như trên.
