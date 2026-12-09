# Credit & giấy phép

## Asset nhân vật

**KayKit Character Pack: Adventurers** — Kay Lousberg.

- Nguồn: <https://kaylousberg.itch.io/kaykit-adventurers>
- Bản dùng: `KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0`
- Giấy phép: **CC0 1.0 Universal (Public Domain)** — không bắt buộc ghi công; credit để cảm ơn tác giả.
- File trong repo:
  - `apps/client/public/models/mage.glb`
  - `apps/client/public/models/rogue.glb`
  - `apps/client/public/models/knight.glb`

Mỗi GLB chứa toàn bộ animation của pack (~76 clip); game hiện dùng 10 clip:

`Idle`, `Running_A`, `Death_A`, `Hit_A`, `Spellcast_Raise`, `Spellcast_Shoot`, `Spellcast_Long`, `1H_Melee_Attack_Chop`, `Dualwield_Melee_Attack_Slice`, `PickUp`.

## Thư viện

| Thư viện | Giấy phép | Dùng cho |
|---|---|---|
| [Three.js](https://threejs.org/) | MIT | Render 3D |
| [ws](https://github.com/websockets/ws) | MIT | WebSocket server |
| [Vite](https://vitejs.dev/) | MIT | Dev server/build |
| [TypeScript](https://www.typescriptlang.org/) | Apache-2.0 | Ngôn ngữ |
| [tsx](https://github.com/privatenumber/tsx) | MIT | Chạy TS server |

Các `@types/*` đi kèm giấy phép tương ứng của DefinitelyTyped (MIT/Apache-2.0).

## Nội dung tự làm

- **Icon/HUD**: SVG vẽ tay trong `apps/client/src/icons.ts`, không dùng icon pack bên ngoài.
- **SFX**: tổng hợp WebAudio trong `apps/client/src/audio.ts`; không có file âm thanh/sample.
- **VFX**: texture sinh bằng canvas + particle trong `apps/client/src/vfx.ts`.
- **Map/kit/bot/gameplay**: thiết kế và code trong repo.
- **Font**: dùng font hệ thống (`ui-monospace`, `system-ui`), không tải font ngoài.

## Giấy phép code

Repo **chưa có giấy phép cho phần code** (chưa chọn MIT/GPL/…). Nếu muốn public theo một giấy phép cụ thể, thêm file `LICENSE` ở root. Asset CC0 và thư viện bên thứ ba giữ giấy phép riêng như trên.
