/*************************************************
 * export_orders — Đồng bộ hàng loạt đơn về webapp đóng gói
 * ------------------------------------------------
 * MỤC ĐÍCH: webapp tải toàn bộ đơn một lần về máy (IndexedDB) rồi tra cứu
 * tại chỗ tức thì, thay vì gọi lookup_by_tracking cho từng lần quét
 * (đo thực tế 02/12/2026: mỗi lần gọi lookup tốn ~7–27 giây).
 *
 * CÁCH LẮP (làm 1 lần ở phía Apps Script):
 * 1. Mở project Apps Script đang chạy API lookup_by_tracking hiện tại.
 * 2. Tạo file mới tên "export_orders.gs", dán toàn bộ nội dung file này vào.
 * 3. Trong hàm doPost(e) hiện có, thêm nhánh rẽ TRƯỚC nhánh mặc định:
 *        if (body.action === "export_orders") return handleExportOrders_(body);
 *    (body = object JSON đã parse từ e.postData.contents, như code hiện tại.)
 * 4. Sửa hàm buildAllOrdersByTracking_() bên dưới để đọc ĐÚNG nguồn dữ liệu
 *    mà lookup_by_tracking đang dùng (cùng Sheet, cùng cách ghép sản phẩm).
 * 5. Deploy > Manage deployments > sửa bản deploy hiện tại > Version: New
 *    version > Deploy. (Bắt buộc tạo version mới, nếu không code mới không chạy.)
 *
 * HỢP ĐỒNG DỮ LIỆU (webapp đang chờ đúng shape này):
 * Request : { action:"export_orders", version:"v1", token:"...", since:"<ISO hoặc rỗng>" }
 * Response: {
 *   success: true,
 *   server_time: "<ISO>",
 *   full: true,               // true = webapp thay toàn bộ bản sao trên máy
 *   orders: [
 *     {
 *       tracking_number: "SPXVN...",
 *       order_code: "261202...",
 *       order_status: "...",       // dùng để phát hiện đơn hủy
 *       system_status: "...",      // trạng thái trên hệ thống (đã đóng gói / đã hủy / để trống)
 *       total_price_text: "150.000đ",
 *       products: [
 *         { product_image_url:"...", product_name:"...", sku_or_variation:"...",
 *           product_sku:"...", quantity: 2 }
 *       ]
 *     }
 *   ]
 * }
 * LƯU Ý: mỗi phần tử orders[] phải GIỐNG HỆT 1 phần tử trong mảng orders[]
 * mà lookup_by_tracking trả về, cộng thêm tracking_number.
 *************************************************/

function handleExportOrders_(body) {
  // TODO: thay hằng số token cho khớp với cơ chế kiểm tra token hiện tại của project.
  var EXPECTED_TOKEN = "congquyen123";
  if (String(body.token || "") !== EXPECTED_TOKEN) {
    return jsonOut_({ success: false, error: "invalid token" });
  }

  var orders = buildAllOrdersByTracking_();

  // Delta theo "since": bản mẫu này luôn trả FULL cho đơn giản và an toàn
  // (dữ liệu 1 ngày nhỏ). Khi nào muốn delta thật: chỉ trả các đơn có
  // updated_at > body.since và đặt full:false.
  return jsonOut_({
    success: true,
    server_time: new Date().toISOString(),
    full: true,
    orders: orders
  });
}

/**
 * === PHẦN CẦN SỬA THEO DỮ LIỆU THẬT ===
 * Đọc toàn bộ đơn từ CÙNG nguồn mà lookup_by_tracking đang đọc, nhóm theo
 * tracking_number và trả về mảng orders[] theo hợp đồng ở trên.
 *
 * Bản khung dưới đây giả định Sheet có 1 dòng = 1 dòng sản phẩm, với các cột
 * (đổi tên cột / vị trí cho khớp Sheet thật):
 *   tracking_number | order_code | order_status | system_status |
 *   total_price_text | product_image_url | product_name |
 *   sku_or_variation | product_sku | quantity
 */
function buildAllOrdersByTracking_() {
  var SHEET_NAME = "Orders"; // TODO: tên tab thật
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) return [];

  // Đọc 1 lần toàn bộ (batch getValues) — KHÔNG đọc từng dòng trong vòng lặp.
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var head = values[0].map(function (h) { return String(h).trim(); });
  var col = {};
  head.forEach(function (h, i) { col[h] = i; });

  var byTracking = {};   // tracking -> order
  var orderList = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var tracking = String(row[col.tracking_number] || "").trim().toUpperCase();
    if (!tracking) continue;
    var order = byTracking[tracking];
    if (!order) {
      order = {
        tracking_number: tracking,
        order_code: String(row[col.order_code] || ""),
        order_status: String(row[col.order_status] || ""),
        system_status: String(row[col.system_status] || ""),
        total_price_text: String(row[col.total_price_text] || ""),
        products: []
      };
      byTracking[tracking] = order;
      orderList.push(order);
    }
    order.products.push({
      product_image_url: String(row[col.product_image_url] || ""),
      product_name: String(row[col.product_name] || ""),
      sku_or_variation: String(row[col.sku_or_variation] || ""),
      product_sku: String(row[col.product_sku] || ""),
      quantity: Number(row[col.quantity] || 0)
    });
  }
  return orderList;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
