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

## Đồng bộ dữ liệu về máy (tra cứu tức thì)

Đo thực tế 02/12/2026: mỗi lần gọi `lookup_by_tracking` qua Apps Script tốn
~7–27 giây — đây là nút thắt tốc độ lớn nhất, không phải tốc độ quét mã.
Từ bản này, webapp đồng bộ toàn bộ đơn về máy và tra cứu tại chỗ:

- **Cơ chế 2 lớp, không bỏ sót đơn:** quét mã → tra trên máy trước (tức thì,
  <10ms). Không thấy trên máy → tự động tra trực tiếp trên server như cũ, nên
  đơn mới phát sinh chưa kịp đồng bộ vẫn tra được (chỉ chậm lần đầu).
- **Làm mới dữ liệu:** tự đồng bộ khi mở app + mỗi 3 phút khi app đang mở +
  nút "🔄 Đồng bộ ngay". Thanh đồng bộ luôn hiện "Đã đồng bộ lúc … • N đơn".
- **Bắt đơn hủy kịp thời:** nếu dữ liệu trên máy cũ quá 3 phút, sau khi hiện
  kết quả app lặng lẽ đối chiếu trạng thái với server ở nền và tự cập nhật
  nếu trạng thái thay đổi (ví dụ đơn vừa hủy).
- **Lưu trữ:** IndexedDB (fallback localStorage), bản sao chỉ là bộ nhớ đệm —
  server vẫn là nguồn sự thật.

### Việc cần làm ở phía Apps Script (1 lần)
Webapp gọi action mới `export_orders` qua proxy `/api/sync`. Muốn đồng bộ
hoạt động, mở project Apps Script hiện tại và lắp thêm file mẫu
[`apps-script/export_orders.gs`](apps-script/export_orders.gs) (trong file có
hướng dẫn 5 bước: thêm nhánh `export_orders` vào `doPost`, trỏ hàm đọc dữ
liệu vào đúng Sheet đang dùng cho `lookup_by_tracking`, deploy version mới).
Chưa lắp cũng không sao: webapp tự nhận biết server chưa hỗ trợ, hiện thông
báo ở thanh đồng bộ và quay về tra cứu trực tiếp như trước.

## Cấu trúc
```
index.html                  ← toàn bộ giao diện + logic quét/tra cứu/đồng bộ
functions/api/lookup.js     ← proxy Cloudflare (POST /api/lookup)
functions/api/sync.js       ← proxy Cloudflare đồng bộ hàng loạt (POST /api/sync)
apps-script/export_orders.gs ← mẫu code Apps Script cho action export_orders
wrangler.toml               ← cấu hình Pages (tuỳ chọn)
```
