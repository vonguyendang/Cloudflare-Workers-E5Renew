# Hướng dẫn triển khai hệ thống duy trì Microsoft 365 E5 Developer

Hệ thống duy trì gói **Microsoft 365 E5 Developer** bằng **Cloudflare Workers + Power Platform + Telegram Bot** hoạt động theo cơ chế tạo tín hiệu phát triển thực tế đa dịch vụ (**Entra ID, Exchange, Calendar, To Do, Teams, Security, Intune, Dataverse Web API**) và **tuyệt đối tránh đụng vào OneDrive, SharePoint, OneNote hay Planner** để giữ an toàn tài khoản.

Tài liệu này hướng dẫn chi tiết từng bước từ đầu đến cuối cho bộ mã nguồn mới nhất (**33 kịch bản API + tự động xoay vòng dọn rác Dataverse**).

---

## Phần 1: Chuẩn bị tài nguyên (Miễn phí)

Trước khi bắt đầu, hãy chuẩn bị sẵn 3 tài nguyên sau:

1. **Tài khoản Microsoft 365 E5 Developer** có quyền **Global Administrator** (ví dụ: `admin@<ten-tenant>.onmicrosoft.com`).
2. **Tài khoản Cloudflare** (gói Free dùng đủ 100.000 request/ngày).
3. **Telegram Bot & Chat ID**:
   - Mở Telegram, tìm `@BotFather` ➔ gửi lệnh `/newbot` ➔ đặt tên và username (kết thúc bằng `bot`) ➔ lưu lại **Bot Token** (`TGBOT_TOKEN`).
   - Lấy **Chat ID** (`TGBOT_CHAT_ID`):
     - Nếu nhận tin nhắn cá nhân: nhắn `/start` cho bot vừa tạo, sau đó mở `@userinfobot` (hoặc `@getidsbot`) để lấy ID số (ví dụ `123456789`).
     - Nếu nhận trong **Group / Channel**: thêm bot vào nhóm (cấp quyền gửi tin nhắn), sau đó lấy ID nhóm (thường bắt đầu bằng `-100...`).
     - Nếu nhóm có bật **Topics (Forum)**: dùng định dạng `<Chat_ID>:<Topic_ID>` (ví dụ `-1001234567890:42`).

---

## Phần 2: Thiết lập Power Platform (Dataverse, Power Apps, Power BI, Power Automate)

### 1. Tạo bảng dữ liệu trên Dataverse

1. Truy cập https://make.powerapps.com và đăng nhập bằng tài khoản admin E5.
2. Kiểm tra góc trên bên phải mục **Environment** đang chọn đúng môi trường mặc định (ví dụ: `<Tenant> (default)`).
3. Ở menu bên trái, vào **Tables** (*Bảng*) ➔ bấm **+ New table** (*+ Bảng mới*) ➔ chọn **Add columns and data** (*Thêm cột và dữ liệu*) hoặc **Set advanced properties** (*Đặt thuộc tính nâng cao*):
   - **Display name** (*Tên hiển thị*): `DevActivityLog`
     *(Hệ thống sẽ tự sinh Plural name là `DevActivityLogs` và Logical name là `new_devactivitylog` — giữ nguyên mặc định này).*
   - **Primary column** (*Cột chính*): đổi **Display name** thành `ActivityName` (Logical name tự sinh: `new_activityname`, kiểu dữ liệu: *Single line of text*).
   - Bấm **+ New column** (*Thêm cột mới*):
     - **Display name**: `MetricValue` (Logical name tự sinh: `new_metricvalue`).
     - **Data type**: chọn **Number** ➔ **Whole number** (*Số nguyên*).
4. Bấm **Save** (*Lưu*) để tạo bảng.
5. **Lấy đường dẫn môi trường Dataverse (`DATAVERSE_ROOT`)**:
   - Bấm biểu tượng **Bánh răng (Settings)** ở góc trên bên phải ➔ chọn **Session details** (*Chi tiết phiên*).
   - Copy giá trị ở dòng **Instance URL** (dạng `https://orgxxxxxxxx.crm5.dynamics.com`, **không** có dấu `/` ở cuối).

> [!IMPORTANT]
> Tên logic bảng bắt buộc là `new_devactivitylog` (số nhiều trên API là `new_devactivitylogs`) và 2 cột là `new_activityname`, `new_metricvalue` để khớp với code trong `src/index.js`.

### 2. Tạo ứng dụng Power Apps & Báo cáo Power BI

- **Power Apps:**
  1. Tại trang chi tiết bảng `DevActivityLog` vừa tạo, bấm **Create an app** (*Tạo ứng dụng*).
  2. Đặt tên ứng dụng là `Dev Activity Tracker` ➔ bấm **Create**.
  3. Chờ trình thiết kế mở lên, bấm biểu tượng **Save** (Lưu) ở góc trên bên phải ➔ bấm **Publish** (*Phát hành*) ➔ xác nhận **Publish this version** để có tín hiệu ứng dụng chạy trực tiếp (*Live*).
- **Power BI:**
  1. Truy cập https://app.powerbi.com ➔ vào **My workspace** ở menu bên trái.
  2. Bấm **+ New** (*+ Mới*) ➔ chọn **Semantic model** (*Mô hình ngữ nghĩa*) hoặc **Get data** ➔ chọn nguồn **Dataverse**.
  3. Dán **Instance URL** của Dataverse ở bước trên vào ➔ chọn **Next** (đăng nhập bằng tài khoản admin E5 nếu được hỏi).
  4. Tích chọn bảng `new_devactivitylog` ➔ bấm **Create**.
  5. Tạo một biểu đồ đơn giản (ví dụ: *Clustered bar chart*) kéo 2 cột `new_activityname` và `new_metricvalue` vào ➔ bấm **Save** và đặt tên báo cáo là `Dev Telemetry Report`.

### 3. Tạo luồng tự động Power Automate gửi tin nhắn Teams

1. Truy cập https://make.powerautomate.com ➔ chọn **+ Create** (*+ Tạo*) ở menu trái ➔ chọn **Scheduled cloud flow** (*Dòng đám mây đã lên lịch*).
2. Điền thông tin:
   - **Flow name**: `Weekly Dev Ecosystem Pulse`
   - **Repeat every**: `1` **Week**, chọn 2 ngày/tuần (ví dụ: **Monday** và **Thursday** lúc `09:00`).
   - Bấm **Create**.
3. Trong giao diện thiết kế Flow, bấm dấu **`+`** bên dưới *Recurrence* ➔ chọn **Add an action** ➔ tìm **Microsoft Teams** ➔ chọn **Post message in a chat or channel**:
   - **Post as**: `Flow bot`
   - **Post in**: `Channel`
   - **Team**: chọn nhóm của bạn (ví dụ: `Sale Team`)
   - **Channel**: `General`
   - **Message**: `Weekly developer telemetry updated.`
4. Bấm **Save** ở góc trên bên phải và kiểm tra trạng thái Flow đang ở chế độ **On** (*Đang bật*).

---

## Phần 3: Đăng ký ứng dụng trên Microsoft Entra ID

1. Truy cập https://entra.microsoft.com ➔ menu trái chọn **Applications** ➔ **App registrations** ➔ bấm **+ New registration**:
   - **Name**: `MS E5 Renewal`
   - **Supported account types**: chọn *Accounts in this organizational directory only (Single tenant)* (hoặc *Multitenant*).
   - **Redirect URI**: chọn nền tảng **Web**, nhập `https://<ten-worker>.<subdomain>.workers.dev/callback` (ví dụ: `https://e5renew.yourname.workers.dev/callback`).
   - Bấm **Register**.
2. Tại trang **Overview** của app vừa tạo, copy **Application (client) ID** (đây là `MS_CLIENT_ID`).
3. Vào mục **Certificates & secrets** ở menu trái ➔ tab **Client secrets** ➔ bấm **+ New client secret**:
   - **Description**: `e5renew-secret`
   - **Expires**: chọn **730 days (24 months)** (tối đa).
   - Bấm **Add** và **copy ngay cột Value** (đây là `MS_CLIENT_SECRET` — lưu ý chỉ hiện 1 lần duy nhất, không copy cột *Secret ID*).
4. Vào mục **API permissions** ở menu trái ➔ bấm **+ Add a permission** và thêm đủ **18 quyền ủy quyền (Delegated permissions)** sau:
   - Chọn **Microsoft Graph** ➔ **Delegated permissions** ➔ tìm và tích đủ **17 quyền**:
     - `User.Read`, `User.ReadBasic.All`, `People.Read`, `Organization.Read.All`, `Application.Read.All`, `Directory.Read.All`
     - `Mail.ReadWrite`, `MailboxSettings.Read`, `Contacts.ReadWrite`
     - `Calendars.ReadWrite`, `Tasks.ReadWrite`
     - `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `Chat.Read`
     - `SecurityEvents.Read.All`, `DeviceManagementManagedDevices.Read.All`, `Reports.Read.All`
   - Bấm **+ Add a permission** lần nữa ➔ chọn tab **APIs my organization uses** (hoặc **Microsoft APIs**) ➔ tìm **Dynamics CRM** ➔ **Delegated permissions** ➔ tích `user_impersonation` ➔ bấm **Add permissions**.
5. Bấm nút **Grant admin consent for \<Tên Tenant\>** ➔ chọn **Yes**. Đảm bảo toàn bộ 18 quyền đều hiện dấu tích xanh **Granted**.

---

## Phần 4: Triển khai Cloudflare Worker & KV Storage

### 1. Tạo KV Namespace và Worker

1. Đăng nhập https://dash.cloudflare.com ➔ menu trái chọn **Workers & Pages** ➔ **KV** ➔ bấm **Create a namespace**:
   - Đặt tên: `E5_TOKEN_KV` ➔ bấm **Add**.
2. Quay lại **Workers & Pages** ➔ bấm **Create** ➔ **Create Worker**:
   - Đặt tên Worker: `e5renew` ➔ bấm **Deploy**.

### 2. Cấu hình Bindings & Biến môi trường (Variables and Secrets)

Mở Worker `e5renew` ➔ vào thẻ **Settings**:

- **KV Namespace Bindings** (mục *Bindings*):
  - Bấm **Add** ➔ chọn **KV Namespace**.
  - **Variable name**: `Token` *(bắt buộc viết hoa chữ `T`)*.
  - **KV namespace**: chọn `E5_TOKEN_KV` ➔ bấm **Save**.
- **Variables and Secrets** (mục *Variables and Secrets*):
  Bấm **Add** để thêm đủ các biến sau (khuyến nghị chọn **Encrypt** cho các khóa bảo mật):

| Tên biến | Giá trị | Ghi chú |
| --- | --- | --- |
| `MS_CLIENT_ID` | `<Application (client) ID>` | Lấy từ Entra ID Overview |
| `MS_CLIENT_SECRET` | `<Client Secret Value>` | Cột **Value** vừa tạo ở Phần 3 |
| `MS_REDIRECT_URI` | `https://e5renew.<sub-domain>.workers.dev/callback` | Khớp 100% với Redirect URI trên Entra ID |
| `TGBOT_TOKEN` | `<Token Bot Telegram>` | Lấy từ `@BotFather` |
| `TGBOT_CHAT_ID` | `<Chat ID>` hoặc `<Chat ID>:<Topic ID>` | Hỗ trợ nhiều ID cách nhau dấu phẩy |
| `CRON_PATH` | `/run-secret-check` *(Tùy chọn)* | Đường dẫn bí mật để chạy tay qua URL |

### 3. Nạp mã nguồn `src/index.js`

1. Ở trang quản lý Worker `e5renew`, bấm **Edit code** (biểu tượng `</>` ở góc trên bên phải).
2. Xóa toàn bộ code mẫu mặc định, copy toàn bộ nội dung file [`src/index.js`](src/index.js) dán vào.
3. Sửa dòng 4: thay `DATAVERSE_ROOT` thành **Instance URL** Dataverse bạn đã lấy ở Phần 2:
   ```javascript
   var DATAVERSE_ROOT = "https://orgxxxxxxxx.crm5.dynamics.com";
   ```
4. Bấm **Deploy** ở góc trên bên phải để lưu và xuất bản Worker.

### 4. Cài đặt lịch chạy tự động (Cron Triggers)

1. Trong trang quản lý Worker `e5renew`, vào **Settings** ➔ **Trigger Events** ➔ **Cron Triggers** ➔ bấm **Add Cron Trigger**.
2. Nhập biểu thức chạy 6 tiếng/lần (4 lần/ngày, giãn cách an toàn tránh nghẽn API):
   ```text
   0 */6 * * *
   ```
3. Bấm **Add Cron Trigger**.

---

## Phần 5: Kích hoạt, Kiểm tra & Vận hành

1. **Cấp quyền lần đầu:**
   - Mở trình duyệt truy cập `https://e5renew.<subdomain>.workers.dev/login`.
   - Đăng nhập bằng tài khoản Global Admin E5 ➔ tích chọn **Consent on behalf of your organization** ➔ bấm **Accept**.
   - Nếu thành công, màn hình sẽ hiển thị: `Successfully logged in as ... (Graph + Dataverse ready)`.
2. **Kiểm tra chạy thử:**
   - Trên Cloudflare Dashboard, vào mục **Cron Triggers** của Worker ➔ bấm nút **Trigger** (hoặc mở trình duyệt truy cập `https://e5renew.<subdomain>.workers.dev/run-secret-check` nếu đã đặt `CRON_PATH`).
   - Bot Telegram sẽ gửi ngay báo cáo gồm: thông tin App, ngày hết hạn Client Secret, số ngày còn lại, và nhật ký các tác vụ API kèm trạng thái `✅` của Dataverse (`201/200` hoặc `204/200`).
3. **Bảo trì định kỳ:**
   - **Không cần mở lại trang web:** Token tự động gia hạn ngầm mỗi khi Cron chạy (miễn là khoảng cách giữa các lần chạy dưới 90 ngày).
   - **Theo dõi hạn Client Secret:** Cảnh báo đỏ 🚨 sẽ tự bật trên Telegram khi Secret còn dưới 14 ngày. Lúc đó bạn chỉ cần vào Entra ID tạo Client Secret mới và cập nhật lại biến `MS_CLIENT_SECRET` trên Cloudflare là xong.

---

## Phần 6: Xử lý sự cố thường gặp (Troubleshooting)

- **Lỗi `Missing MS_CLIENT_ID, MS_CLIENT_SECRET or MS_REDIRECT_URI`:** Kiểm tra lại tên biến môi trường trong Cloudflare Worker **Settings ➔ Variables and Secrets** xem đã đúng chính tả và đã bấm **Deploy** lại chưa.
- **Lỗi `AADSTS50011: The redirect URI specified in the request does not match...`:** URL trong `MS_REDIRECT_URI` trên Cloudflare và **Redirect URI** trên Entra ID phải giống nhau tuyệt đối từng ký tự (kể cả `https://` và `/callback`, không có dấu `/` thừa).
- **Dataverse báo `⚠️ Chưa có quyền hoặc cần Authorize lại (401)`:**
  - Kiểm tra `DATAVERSE_ROOT` trong `src/index.js` đã đúng Instance URL chưa (không có `/` ở cuối).
  - Kiểm tra đã thêm quyền `Dynamics CRM -> user_impersonation` và bấm **Grant admin consent** trên Entra ID chưa.
  - Sau khi sửa, truy cập lại `/login` để cấp quyền lại.
- **Dataverse báo `❌ Ghi bản ghi lỗi (404)`:** Tên bảng trên Dataverse chưa khớp `new_devactivitylogs` (tên số nhiều) hoặc thiếu cột `new_activityname` / `new_metricvalue`.
- **Không nhận được tin nhắn Telegram:** Kiểm tra lại `TGBOT_TOKEN`, `TGBOT_CHAT_ID` và đảm bảo bạn đã bấm **Start** với bot (hoặc đã thêm bot vào nhóm/kênh).
