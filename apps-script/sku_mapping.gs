/*************************************************
 * sku_mapping — Map SKU đơn hàng -> thông tin sản phẩm ở file MTV Quản lý
 * ------------------------------------------------
 * VIỆC CỦA FILE NÀY:
 * Mỗi khi có dữ liệu mới ở tab OrderItems (file đơn hàng — chính là file
 * mà MTV Shopee Sync API đang ghi), trích xuất SKU hiệu lực từ product_sku,
 * truy vấn (CHỈ ĐỌC) sang file "MTV — Quản lý sản phẩm, SKU & tồn kho",
 * tab SKUs, rồi ghi kết quả map vào 2 tab MỚI trong file đơn hàng:
 *   - "SkuMap"   : chi tiết từng dòng OrderItems đã map (đối soát về sau)
 *   - "SkuCosts" : effective_sku -> giá nhập, để export_orders.gs sẵn có
 *                  tự gắn "Giá nhập" cho webapp đóng gói.
 *
 * NGUYÊN TẮC BẤT DI BẤT DỊCH:
 * - File MTV Quản lý CHỈ ĐƯỢC ĐỌC (getValues). Hàm duy nhất chạm vào file
 *   đó là readSkuMasterIndex_() và nó không hề có lệnh ghi.
 * - KHÔNG sửa tab Orders / OrderItems (giữ nguyên schema cho ensureSheets_).
 *
 * QUY TẮC TRÍCH XUẤT SKU (Hoan chốt 02/12/2026):
 * - product_sku dạng 1 mã:  "U00000127"            -> U00000127
 * - product_sku dạng nhiều mã (có phân loại con):
 *       "U00000093 U00000095"                      -> lấy mã CUỐI: U00000095
 *   (Đã kiểm chứng trên dữ liệu thật: U00000093 là SKU gốc của P00000028
 *    không có phân loại/giá nhập; U00000095 mới là biến thể "2 chai",
 *    giá nhập 32,000. U00000127 = Lịch Vạn Sự 2027, giá nhập 4,500.)
 *
 * CÁCH KÍCH HOẠT (3 lớp, vì trigger onEdit/onChange của Sheets KHÔNG bắt
 * được dữ liệu do script/API ghi vào — dữ liệu ở đây do chính sync API ghi):
 * 1. CHÍNH — móc vào cuối luồng sync_orders trong doPost (file cũ), thêm
 *    NGAY TRƯỚC dòng `return json_({ success: failed === 0, ... })`:
 *        try { processSkuMapping_(); } catch (mapErr) {}
 *    (processSkuMapping_ không tự khóa — nó chạy bên trong Lock của sync;
 *     lỗi map tuyệt đối không được làm hỏng sync.)
 * 2. LỚP DỰ PHÒNG — time trigger mỗi 5 phút: chạy installSkuMapping()
 *    một lần để cài; nó cũng cài thêm onChange cho file đơn hàng
 *    (bắt các lần sửa tay trên Sheet).
 * 3. Chạy tay bất cứ lúc nào bằng hàm processSkuMapping (có khóa riêng).
 *************************************************/

const MGMT_SPREADSHEET_ID = "1G-Iv9olMqG1s7Rxy_PafY3Sf_ct89HfZpCN0clBvhwA"; // MTV — Quản lý sản phẩm, SKU & tồn kho
const MGMT_SKU_SHEET = "SKUs";
// Cột trong tab SKUs của file Quản lý (index 0-based, đã đối chiếu header thật):
// A SKU | B Product ID | C Tên sản phẩm (tra cứu) | D Tên biến thể/phân loại |
// G Đơn vị | H Giá nhập | I Giá bán Shopee | M Trạng thái | O Image Url
const MGMT_COL = { sku: 0, productId: 1, lookupName: 2, variation: 3, unit: 6, cost: 7, salePrice: 8, status: 12, imageUrl: 14 };

const SKU_MAP_HEADERS = ["order_code", "product_sku_raw", "effective_sku", "matched",
  "lookup_name", "variation", "unit", "cost_price", "sale_price", "product_id", "master_status", "mapped_at"];
const SKU_COSTS_HEADERS = ["product_sku", "cost_price_text"];

/** Trích SKU hiệu lực: tách theo khoảng trắng, lấy mã CUỐI cùng. */
function effectiveSku_(rawProductSku) {
  const tokens = String(rawProductSku || "").split(/\s+/).map(s => s.trim()).filter(Boolean);
  if (!tokens.length) return "";
  const uTokens = tokens.filter(t => /^U\d+$/i.test(t));
  return (uTokens.length ? uTokens[uTokens.length - 1] : tokens[tokens.length - 1]).toUpperCase();
}

/**
 * ĐỌC file MTV Quản lý — CHỈ ĐỌC, không ghi bất cứ thứ gì vào file này.
 * Trả về Map: SKU -> thông tin sản phẩm/phân loại.
 */
function readSkuMasterIndex_() {
  const mgmt = SpreadsheetApp.openById(MGMT_SPREADSHEET_ID);
  const sheet = mgmt.getSheetByName(MGMT_SKU_SHEET);
  if (!sheet) throw new Error("Không thấy tab " + MGMT_SKU_SHEET + " trong file MTV Quản lý");
  const values = sheet.getDataRange().getValues(); // <-- chỉ đọc
  const index = new Map();
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const sku = String(row[MGMT_COL.sku] || "").trim().toUpperCase();
    if (!sku) continue;
    index.set(sku, {
      product_id: String(row[MGMT_COL.productId] || ""),
      lookup_name: String(row[MGMT_COL.lookupName] || ""),
      variation: String(row[MGMT_COL.variation] || ""),
      unit: String(row[MGMT_COL.unit] || ""),
      cost_price: String(row[MGMT_COL.cost] || ""),
      sale_price: String(row[MGMT_COL.salePrice] || ""),
      status: String(row[MGMT_COL.status] || ""),
      image_url: String(row[MGMT_COL.imageUrl] || "")
    });
  }
  return index;
}

/** Gốc xử lý (không tự khóa) — doPost gọi hàm này khi đang giữ Lock của sync. */
function processSkuMapping_() {
  const spreadsheet = openSpreadsheet_(); // file ĐƠN HÀNG (SPREADSHEET_ID) — file được phép ghi
  ensureSheets_(spreadsheet);
  const itemsSheet = spreadsheet.getSheetByName("OrderItems");
  const itemRows = readDataRows_(itemsSheet, SHEET_HEADERS.OrderItems.length);
  if (!itemRows.length) return { mapped: 0, unmatched: 0 };

  const mapSheet = ensureTab_(spreadsheet, "SkuMap", SKU_MAP_HEADERS);
  const costsSheet = ensureTab_(spreadsheet, "SkuCosts", SKU_COSTS_HEADERS);

  // Trạng thái đã có trong SkuMap: key -> { rowIndex, matched }
  // Dòng đã MATCH thì bỏ qua; dòng CHƯA match thì quét lại mỗi lượt (để khi
  // SKU được bổ sung vào file Quản lý, dòng tự chuyển thành matched và được
  // cập nhật tại chỗ, không sinh dòng trùng).
  // ĐỒNG THỜI nạp luôn giá nhập của các dòng đã matched vào bảng costs:
  // SkuCosts vì thế TỰ LÀNH — nếu tab SkuCosts bị xoá/trống hoặc lượt chạy
  // đầu lỗi giữa chừng sau khi đã ghi SkuMap, lượt sau vẫn khôi phục đủ giá
  // từ chính SkuMap, không mất vĩnh viễn như bản trước.
  const existing = new Map();
  const costs = new Map();
  if (mapSheet.getLastRow() > 1) {
    // A order_code | B raw | C effective_sku | D matched | ... | H cost_price
    mapSheet.getRange(2, 1, mapSheet.getLastRow() - 1, 8).getValues()
      .forEach((r, i) => {
        const matched = r[3] === true || String(r[3]).toUpperCase() === "TRUE";
        existing.set(String(r[0]) + "|" + String(r[1]), { rowIndex: i + 2, matched: matched });
        if (matched && r[2] && r[7]) costs.set(String(r[2]), formatVndText_(r[7]));
      });
  }
  // SkuCosts hiện có: effective_sku -> cost_price_text (gộp thêm nếu có)
  if (costsSheet.getLastRow() > 1) {
    costsSheet.getRange(2, 1, costsSheet.getLastRow() - 1, 2).getValues()
      .forEach(r => { if (r[0] && !costs.has(String(r[0]))) costs.set(String(r[0]), String(r[1] || "")); });
  }

  const master = readSkuMasterIndex_(); // <-- truy vấn chỉ-đọc sang file Quản lý
  const now = new Date().toISOString();
  const newRows = [];
  let mappedCount = 0, unmatched = 0;
  itemRows.forEach(row => {
    const orderCode = String(row[0] || "");
    const rawSku = String(row[4] || "");
    if (!orderCode || !rawSku) return;
    const key = orderCode + "|" + rawSku;
    const prev = existing.get(key);
    if (prev && prev.matched) return;
    const eff = effectiveSku_(rawSku);
    const info = master.get(eff);
    if (info) {
      const outRow = [orderCode, rawSku, eff, true, info.lookup_name, info.variation,
        info.unit, info.cost_price, info.sale_price, info.product_id, info.status, now];
      if (prev) { // dòng chưa-match cũ -> cập nhật tại chỗ
        mapSheet.getRange(prev.rowIndex, 1, 1, SKU_MAP_HEADERS.length).setValues([outRow]);
        prev.matched = true;
      } else {
        newRows.push(outRow);
        existing.set(key, { rowIndex: -1, matched: true });
      }
      mappedCount++;
      if (info.cost_price) costs.set(eff, formatVndText_(info.cost_price));
    } else {
      if (!prev) { // chỉ ghi dòng chưa-match một lần; các lượt sau tự thử lại
        newRows.push([orderCode, rawSku, eff, false, "", "", "", "", "", "", "Không có SKU này trong file Quản lý", now]);
        existing.set(key, { rowIndex: -1, matched: false });
      }
      unmatched++;
    }
  });

  if (newRows.length) {
    mapSheet.getRange(mapSheet.getLastRow() + 1, 1, newRows.length, SKU_MAP_HEADERS.length).setValues(newRows);
  }
  // Viết lại SkuCosts (tab nhỏ, là tab của hệ thống map trong file đơn hàng)
  if (costs.size) {
    const rows = Array.from(costs.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (costsSheet.getLastRow() > 1) costsSheet.getRange(2, 1, costsSheet.getLastRow() - 1, 2).clearContent();
    costsSheet.getRange(2, 1, rows.length, 2).setValues(rows);
  }
  return { mapped: mappedCount, unmatched: unmatched };
}

/** Entry cho trigger/chạy tay — có khóa riêng, gọi bản gốc ở trong. */
function processSkuMapping() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const out = processSkuMapping_();
    Logger.log("SkuMapping: mapped=" + out.mapped + " unmatched=" + out.unmatched);
    return out;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Chẩn đoán giá nhập: Run > debugSkuMapping, đọc Execution log.
 * Cho biết từng khâu: master có bao nhiêu SKU có giá, OrderItems có bao
 * nhiêu dòng map được, bao nhiêu dòng map được CÓ giá, SkuCosts đang có
 * bao nhiêu dòng — kèm 5 mẫu map gần nhất để đối chiếu bằng mắt.
 */
function debugSkuMapping() {
  const master = readSkuMasterIndex_();
  let masterWithCost = 0;
  master.forEach(info => { if (info.cost_price) masterWithCost++; });
  Logger.log("File Quản lý: " + master.size + " SKU, trong đó " + masterWithCost + " SKU có giá nhập.");

  const spreadsheet = openSpreadsheet_();
  const itemRows = readDataRows_(spreadsheet.getSheetByName("OrderItems"), SHEET_HEADERS.OrderItems.length);
  let matched = 0, matchedWithCost = 0;
  const samples = [];
  itemRows.forEach(row => {
    const eff = effectiveSku_(row[4]);
    const info = master.get(eff);
    if (info) {
      matched++;
      if (info.cost_price) matchedWithCost++;
      if (samples.length < 5) samples.push(row[4] + " -> " + eff + " | " + info.lookup_name +
        " | giá nhập master: '" + (info.cost_price || "(TRỐNG)") + "'");
    }
  });
  Logger.log("OrderItems: " + itemRows.length + " dòng | map được: " + matched + " | map được và CÓ giá: " + matchedWithCost);
  samples.forEach(s => Logger.log("  mẫu: " + s));

  const costsSheet = spreadsheet.getSheetByName("SkuCosts");
  Logger.log("Tab SkuCosts hiện có: " + (costsSheet ? Math.max(costsSheet.getLastRow() - 1, 0) : 0) + " dòng giá.");
  const mapSheet = spreadsheet.getSheetByName("SkuMap");
  Logger.log("Tab SkuMap hiện có: " + (mapSheet ? Math.max(mapSheet.getLastRow() - 1, 0) : 0) + " dòng.");
}

/** Cài trigger: chạy installSkuMapping() MỘT lần trong editor. */
function installSkuMapping() {
  // Xoá trigger cũ của chính hàm này để không bị trùng
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === "processSkuMapping")
    .forEach(t => ScriptApp.deleteTrigger(t));
  // Lớp dự phòng chính: quét mỗi 5 phút
  ScriptApp.newTrigger("processSkuMapping").timeBased().everyMinutes(5).create();
  // Thêm onChange cho file đơn hàng (bắt sửa tay trên Sheet; dữ liệu do API
  // ghi sẽ do móc trong doPost + trigger giờ lo)
  try {
    ScriptApp.newTrigger("processSkuMapping").forSpreadsheet(openSpreadsheet_()).onChange().create();
  } catch (e) {
    Logger.log("Không cài được onChange (không sao, đã có móc doPost + trigger 5 phút): " + e.message);
  }
  Logger.log("Đã cài trigger map SKU: mỗi 5 phút + onChange + móc trong doPost (cần thêm tay 1 dòng).");
}

/** Test khô trong editor: chỉ đọc + log, KHÔNG ghi gì cả. */
function testSkuMapping() {
  const master = readSkuMasterIndex_();
  ["U00000127", "U00000093 U00000095", "U99999999"].forEach(raw => {
    const eff = effectiveSku_(raw);
    const info = master.get(eff);
    Logger.log(raw + " -> effective=" + eff + " -> " + (info
      ? ("MATCH: " + info.lookup_name + " | phân loại: " + (info.variation || "(không)") + " | giá nhập: " + (info.cost_price || "(trống)"))
      : "KHÔNG MATCH"));
  });
}

function ensureTab_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** "32,000" / 32000 -> "32.000đ" cho webapp hiển thị. */
function formatVndText_(value) {
  const n = Number(String(value).replace(/[^\d.-]/g, ""));
  if (!isFinite(n) || n === 0) return String(value || "");
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "đ";
}
