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
 *
 * GIÁ NHẬP: muốn webapp hiện "Giá nhập" cả ở lần tra trực tiếp (không chỉ
 * khi đồng bộ), lặp lại đúng logic tab SkuCosts ở trên trong
 * lookupByTracking_ của file cũ: tra costBySku theo product_sku (cột E
 * của OrderItems) và gắn product.cost_price_text trước khi trả về.
 *
 * TÊN TRA CỨU: nếu có tab "SkuMap" (do sku_mapping.gs tạo), sản phẩm nào
 * đã map (matched = TRUE) sẽ được THAY product_name bằng lookup_name —
 * tức "Tên sản phẩm (tra cứu)" của file MTV Quản lý. Chưa map thì giữ
 * nguyên tên Shopee. Đồng thời giá nhập tra cả theo SKU hiệu lực (mã
 * cuối) để đơn có product_sku nhiều mã vẫn ra giá.
 *************************************************/

function handleExportOrders_() {
  const spreadsheet = openSpreadsheet_();
  ensureSheets_(spreadsheet);
  const ordersSheet = spreadsheet.getSheetByName("Orders");
  const itemsSheet = spreadsheet.getSheetByName("OrderItems");
  const orderRows = readDataRows_(ordersSheet, SHEET_HEADERS.Orders.length);
  const itemRows = readDataRows_(itemsSheet, SHEET_HEADERS.OrderItems.length);

  // Giá nhập (TUỲ CHỌN): nếu spreadsheet có tab "SkuCosts" với 2 cột
  //   product_sku | cost_price_text
  // thì gắn cost_price_text vào từng sản phẩm theo product_sku để webapp
  // hiển thị "Giá nhập". Không có tab này thì bỏ qua — webapp tự ẩn dòng giá.
  const costBySku = new Map();
  const costSheet = spreadsheet.getSheetByName("SkuCosts");
  if (costSheet && costSheet.getLastRow() > 1) {
    costSheet.getRange(2, 1, costSheet.getLastRow() - 1, 2).getValues().forEach(r => {
      const sku = String(r[0] || "").trim();
      if (sku) costBySku.set(sku, String(r[1] || ""));
    });
  }

  // Tên tra cứu (TUỲ CHỌN): tab "SkuMap" của sku_mapping.gs.
  // Key: order_code|product_sku_raw -> { lookup_name, variation }, chỉ lấy
  // dòng matched. Cột SkuMap: A order_code | B product_sku_raw | D matched |
  // E lookup_name | F variation (Tên biến thể / phân loại ở file Quản lý)
  const lookupInfo = new Map();
  const mapSheet = spreadsheet.getSheetByName("SkuMap");
  if (mapSheet && mapSheet.getLastRow() > 1) {
    mapSheet.getRange(2, 1, mapSheet.getLastRow() - 1, 6).getValues().forEach(r => {
      const matched = r[3] === true || String(r[3]).toUpperCase() === "TRUE";
      if (matched && r[4]) lookupInfo.set(String(r[0]) + "|" + String(r[1]),
        { lookup_name: String(r[4]), variation: String(r[5] || "") });
    });
  }

  // Nhóm sản phẩm theo order_code — cùng cách lookupByTracking_ đang làm.
  const productsByOrder = new Map();
  itemRows.forEach(row => {
    const code = String(row[0] || "");
    if (!productsByOrder.has(code)) productsByOrder.set(code, []);
    const rawSku = String(row[4] || "");
    const info = lookupInfo.get(code + "|" + rawSku);
    const product = {
      // Đã map -> product_name thay bằng "Tên sản phẩm (tra cứu)" và gắn
      // thêm 2 field riêng lookup_name / lookup_variation cho webapp ưu
      // tiên hiển thị; chưa map -> tên Shopee gốc, 2 field kia để trống.
      product_name: info ? info.lookup_name : String(row[1] || ""),
      lookup_name: info ? info.lookup_name : "",
      lookup_variation: info ? info.variation : "",
      product_image_url: String(row[2] || ""),
      sku_or_variation: String(row[3] || ""),
      product_sku: rawSku,
      quantity: Number(row[5] || 0)
    };
    // Giá nhập: tra theo SKU gốc, không có thì tra theo SKU hiệu lực
    // (mã cuối — dùng effectiveSku_ của sku_mapping.gs nếu đã lắp file đó).
    let cost = costBySku.get(rawSku);
    if (!cost && typeof effectiveSku_ === "function") cost = costBySku.get(effectiveSku_(rawSku));
    if (cost) product.cost_price_text = cost;
    productsByOrder.get(code).push(product);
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
