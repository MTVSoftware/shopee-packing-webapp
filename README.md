# Webapp Đóng Gói Shopee — Quét mã vận đơn

Web tĩnh 1 file (`index.html`, JS + Tailwind + html5-qrcode qua CDN, không cần build)
+ 1 Cloudflare Pages Function (`functions/api/lookup.js`) làm proxy tới Apps Script.

## Cách dùng
1. Mở web trên điện thoại / máy tính ở quầy đóng gói.
2. Quét QR/barcode trên phiếu bằng camera, **hoặc** dùng súng quét barcode USB/Bluetooth
   (súng hoạt động như bàn phím: giữ ô nhập luôn focus, quét là tự tra cứu), **hoặc** nhập tay mã vận đơn → Enter.
3. Màn hình hiện: ảnh sản phẩm, tên sản phẩm, phân loại (`sku_or_variation`), SKU và **số lượng thật to**.
   Kèm mã đơn, trạng thái, tổng tiền, link Shopee.
4. Đóng xong bấm **ĐÃ ĐÓNG GÓI XONG** → app cấp **số kiện trong ngày** (1, 2, 3…) — ghi số đó lên kiện.
   - Quét lại đơn đã đóng → cảnh báo vàng + số kiện (chống đóng trùng).
   - Quét đơn đã hủy → cảnh báo đỏ; nếu đã đóng rồi thì báo luôn **kiện số mấy** để tìm ra, không phải bóc từng kiện.

> Trạng thái đóng gói + lịch sử hiện lưu **local trên từng máy** (localStorage).
> Nếu nhiều máy đóng gói cùng lúc và cần đồng bộ trạng thái lên Sheets, cần thêm action
> `mark_packed` / `get_packed` ở phía Apps Script — xem mục "Nâng cấp" dưới.

## API đã test thật (01/12/2026)
POST Apps Script với `Content-Type: text/plain` (để tránh CORS preflight khi gọi thẳng):
```json
{ "action": "lookup_by_tracking", "version": "v1", "token": "congquyen123", "tracking_number": "SPXVN06975227618C" }
```
→ 200, `found: true`, 1 đơn `261201QEQDFEQ8`, 1 sản phẩm, `quantity: 6`. ✔️

## Deploy lên Cloudflare Pages (miễn phí)
### Cách 1 — Kéo thả (nhanh nhất, không cần git)
1. Vào https://dash.cloudflare.com → Workers & Pages → Create → Pages → Upload assets.
2. Đặt tên project, kéo **toàn bộ thư mục này** (gồm `index.html` và thư mục `functions/`) lên → Deploy.
3. Xong: web có HTTPS tại `https://<ten-project>.pages.dev` (HTTPS là bắt buộc để dùng camera).

### Cách 2 — Wrangler CLI
```bash
npx wrangler pages deploy . --project-name shopee-packing
```

### Cách 3 — GitHub
Đẩy thư mục này lên repo → Cloudflare Pages → Connect to Git → Framework preset: **None**, Build command: trống, Output: `/`.

## Giấu token (khuyên làm)
Token đang nằm trong mã nguồn web tĩnh thì ai mở web cũng thấy được.
Để giấu: Cloudflare Pages → project → Settings → Environment variables → thêm
`PACKING_TOKEN = <token của anh>` (Production). Proxy sẽ ưu tiên token này,
và anh có thể đổi token trong file HTML thành chuỗi rỗng.

Bảo vệ thêm: Cloudflare Zero Trust → Access → thêm ứng dụng cho domain pages.dev,
chỉ cho email nhân viên đóng gói truy cập.

## Nâng cấp khi cần (chưa có trong bản này vì API server chưa có action)
- `POST {action:"mark_packed", tracking_number, parcel_no}` → ghi trạng thái lên Sheets, đồng bộ mọi máy.
- `POST {action:"check_status", tracking_number}` → Sheets tự báo đơn hủy theo dữ liệu sync mới nhất.
Hai action này chỉ cần thêm ở Apps Script, giao diện đã có sẵn chỗ hiển thị cảnh báo.

## Cấu trúc
```
index.html                  ← toàn bộ giao diện + logic quét/tra cứu
functions/api/lookup.js     ← proxy Cloudflare (POST /api/lookup)
wrangler.toml               ← cấu hình Pages (tuỳ chọn)
```
