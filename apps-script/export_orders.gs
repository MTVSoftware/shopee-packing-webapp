/*************************************************
 * export_orders — Đồng bộ hàng loạt đơn về webapp đóng gói
 * ------------------------------------------------
 * ĐÃ VIẾT KHỚP VỚI "MTV Shopee Sync API v1" (file script cũ của Hoan):
 * - Dữ liệu nằm ở 2 tab: Orders (16 cột) + OrderItems (6 cột),
 *   dùng đúng SHEET_HEADERS / openSpreadsheet_ / ensureSheets_ /
 *   readDataRows_ / normalizeTrackingNumber_ / json_ của file cũ.
 * - Token + version đã được doPost kiểm tra trước khi rẽ nhánh,
 *   nên file này KHÔNG kiểm tra token lại.
 *
 * CÁCH LẮP (1 lần):
 * 1. Trong project Apps Script, tạo file mới tên "export_orders",
 *    dán toàn bộ nội dung file này vào.
 * 2. Trong doPost của file cũ, NGAY SAU nhánh lookup_by_tracking và
 *    TRƯỚC dòng `if (payload.action !== "sync_orders")`, thêm:
 *        if (payload.action === "export_orders") {
 *          return handleExportOrders_();
 *        }
 * 3. Chạy thử testExportOrders() (chọn hàm trên thanh công cụ > Run),
 *    xem Log: phải thấy số đơn > 0 và 1 đơn mẫu có products[].
 * 4. Deploy > Manage deployments > (bút chì) > Version: New version > Deploy.
 *    Không tạo version mới thì code mới không chạy.
 *
 * HỢP ĐỒNG TRẢ VỀ (đúng shape webapp đang chờ):
 * { success:true, server_time, full:true,
 *   orders: [ { tracking_number, order_code, order_status, system_status,
 *               total_price_text, ..., products: [...] } ] }
 * Mỗi orders[] giống hệt 1 phần tử orders[] của lookup_by_tracking.
 * Đơn chưa có tracking_number bị bỏ qua (chưa quét được); khi extension
 * đồng bộ bổ sung mã vận đơn, lần sync kế tiếp của webapp sẽ nhận được,
 * và webapp còn lớp tra trực tiếp trên server nên không sót đơn.
 *************************************************/

function handleExportOrders_() {
  const spreadsheet = openSpreadsheet_();
  ensureSheets_(spreadsheet);
  const ordersSheet = spreadsheet.getSheetByName("Orders");
  const itemsSheet = spreadsheet.getSheetByName("OrderItems");
  const orderRows = readDataRows_(ordersSheet, SHEET_HEADERS.Orders.length);
  const itemRows = readDataRows_(itemsSheet, SHEET_HEADERS.OrderItems.length);

  // Nhóm sản phẩm theo order_code — cùng cách lookupByTracking_ đang làm.
  const productsByOrder = new Map();
  itemRows.forEach(row => {
    const code = String(row[0] || "");
    if (!productsByOrder.has(code)) productsByOrder.set(code, []);
    productsByOrder.get(code).push({
      product_name: String(row[1] || ""),
      product_image_url: String(row[2] || ""),
      sku_or_variation: String(row[3] || ""),
      product_sku: String(row[4] || ""),
      quantity: Number(row[5] || 0)
    });
  });

  const orders = [];
  orderRows.forEach(row => {
    const trackingNumber = String(row[9] || "").trim();
    if (!trackingNumber) return; // chưa có mã vận đơn -> không quét được, bỏ qua
    orders.push({
      order_code: String(row[0] || ""),
      buyer_username: String(row[1] || ""),
      order_url: String(row[2] || ""),
      total_price_text: String(row[3] || ""),
      payment_method: String(row[4] || ""),
      order_status: String(row[5] || ""),
      status_description: String(row[6] || ""),
      shipping_service: String(row[7] || ""),
      shipping_method: String(row[8] || ""),
      tracking_number: trackingNumber,
      system_status: String(row[15] || ""),
      items_count: Number(row[10] || 0),
      products: productsByOrder.get(String(row[0] || "")) || []
    });
  });

  return json_({
    success: true,
    server_time: new Date().toISOString(),
    full: true,
    orders: orders
  });
}

/** Chạy thử trong editor: Run > testExportOrders, xem Execution log. */
function testExportOrders() {
  const parsed = JSON.parse(handleExportOrders_().getContent());
  Logger.log("success=" + parsed.success + " | Số đơn có mã vận đơn: " + parsed.orders.length);
  if (parsed.orders.length) {
    Logger.log(JSON.stringify(parsed.orders[0]).slice(0, 800));
  }
}
