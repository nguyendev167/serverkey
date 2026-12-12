Astrix : https://t.me/thaydungmodgameioss

# Hướng dẫn sử dụng API xác thực key

Tài liệu dành cho client sử dụng server Key Center tại `https://hnhaov.xyz`.
Đối chiếu mã nguồn commit `4e52f3e` ngày 13/12/2026. Tài liệu mô tả API hiện có; không khẳng định VPS đã cập nhật hoặc đã kiểm tra bằng key thật.

## 1. API cần sử dụng

```text
POST https://hnhaov.xyz/api/activate
```

Endpoint này vừa kích hoạt key mới, vừa kiểm tra lại key đã kích hoạt.
Không cần đăng nhập tài khoản seller, cookie quản trị hoặc token VuotLink để gọi endpoint.

Header bắt buộc theo cấu hình domain hiện tại:

```http
Content-Type: application/json
Origin: https://hnhaov.xyz
```

`Origin` phải khớp origin server đang cấu hình, không có dấu `/` cuối. Đây là kiểm tra nguồn yêu cầu hiện tại, không phải secret hoặc bằng chứng danh tính của client. Dùng HTTPS và giữ kiểm tra chứng chỉ TLS.

## 2. Dữ liệu client gửi lên

```json
{
  "code": "HNHMOD-day-ABC123XYZ9",
  "device": "5cc482bc-4d81-4f4e-8d22-2d3d1c436ef0"
}
```

Các giá trị trong ví dụ là dữ liệu minh họa, không phải key thật.

| Trường | Kiểu | Yêu cầu |
| --- | --- | --- |
| `code` | Chuỗi | Key người dùng nhập; nên giữ nguyên nội dung đã sao chép, bỏ khoảng trắng đầu/cuối. Giới hạn hiện tại: 162 ký tự. |
| `device` | Chuỗi | Mã cài đặt ổn định, dài 16–64 ký tự; chỉ dùng chữ ASCII, số, `_` và `-`. UUID dạng có dấu gạch ngang phù hợp. |

Tạo `device` một lần cho mỗi bản cài đặt rồi lưu lại. Dùng lại chính giá trị đó ở mọi lần kiểm tra; không tạo UUID mới sau mỗi lần bấm đăng nhập. Không cần dùng số điện thoại, IMEI hoặc thông tin cá nhân.

Xóa dữ liệu ứng dụng hoặc cài lại có thể làm mất mã cài đặt. Khi mã thay đổi, key đang gắn với mã cũ sẽ bị từ chối; người quản lý cần gỡ thiết bị trước khi chuyển sang bản cài đặt mới.

Key mới có dạng:

```text
HNHMOD-day-ABC123XYZ9
HNHMOD-week-ABC123XYZ9
HNHMOD-month-ABC123XYZ9
```

Tiền tố và đuôi viết hoa; phần thời hạn viết thường. Key cũ vẫn dùng được. Không suy ra hạn sử dụng từ chữ `day`, `week` hoặc `month`: thời hạn thực tế do server lưu và trả về.

## 3. Kết quả thành công

HTTP `200`, body JSON mẫu:

```json
{
  "expires": 1800000000
}
```

`expires` là thời điểm hết hạn tuyệt đối, dạng Unix timestamp **tính bằng giây**; không phải số giây còn lại. Khi dùng API ngày giờ nhận mili giây, chuyển bằng `expires * 1000`.

Client chỉ chấp nhận thành công khi HTTP là `200`, JSON đúng cấu trúc và `expires` là số nguyên hợp lệ. Không kiểm tra bằng cách tìm chữ `success` trong phản hồi, vì API hiện không trả trường đó.

Lần đầu xác thực thành công:

- Server gắn key với mã cài đặt gửi lên.
- Server bắt đầu tính thời hạn từ thời điểm kích hoạt.
- Thời điểm hết hạn được tính từ số giờ của key đang lưu trên server.

Những lần sau với cùng mã cài đặt: server kiểm tra lại trạng thái và trả thời điểm hết hạn cũ; không cộng thêm thời gian.

## 4. Kết quả thất bại

Body lỗi có dạng:

```json
{
  "error": "Key đang gắn với thiết bị khác."
}
```

| HTTP | Nguyên nhân thường gặp | Xử lý ở client |
| --- | --- | --- |
| `400` | JSON hỏng, thiếu/sai kiểu dữ liệu, key quá dài hoặc mã cài đặt sai định dạng | Sửa dữ liệu gửi; hiển thị thông báo phù hợp. |
| `403` | Sai/thiếu `Origin`, host không được phép hoặc tài khoản cấp key bị khóa | Đọc trường `error` để phân biệt nguyên nhân; không coi là thành công. |
| `404` | Key không tồn tại, hết hạn hoặc bị thu hồi | Từ chối xác thực, yêu cầu kiểm tra lại key. |
| `409` | Key đang gắn với mã cài đặt khác | Giữ nguyên mã cài đặt hiện tại; liên hệ người cấp key để gỡ thiết bị. |
| `413` | Body quá lớn | Chỉ gửi hai trường cần thiết. |
| `415` | Sai hoặc thiếu `Content-Type` | Gửi `application/json`. |
| `405` | Dùng phương thức không được hỗ trợ như `PUT` | Dùng đúng `POST`. |
| `500` | Lỗi nội bộ server | Cho phép thử lại có giới hạn; không cấp quyền từ phản hồi lỗi. |

Mất mạng, timeout, HTML lỗi từ proxy hoặc JSON không hợp lệ đều không phải xác thực thành công. Tránh gửi lại liên tục khi gặp lỗi; khóa nút trong lúc đang có yêu cầu và đặt timeout hữu hạn, chẳng hạn 10 giây.

## 5. Thử bằng lệnh

**Lưu ý:** thay key mẫu bằng key thật sẽ kích hoạt và gắn thiết bị nếu đây là lần thành công đầu tiên. Lệnh dưới đây chỉ là ví dụ, chưa được chạy bằng key thật.

Linux, macOS hoặc Git Bash:

```bash
curl --request POST 'https://hnhaov.xyz/api/activate' \
  --header 'Content-Type: application/json' \
  --header 'Origin: https://hnhaov.xyz' \
  --data '{"code":"HNHMOD-day-ABC123XYZ9","device":"5cc482bc-4d81-4f4e-8d22-2d3d1c436ef0"}' \
  --connect-timeout 5 --max-time 10 --include
```

Windows PowerShell:

```powershell
$headers = @{ Origin = 'https://hnhaov.xyz' }
$body = @{
    code = 'HNHMOD-day-ABC123XYZ9'
    device = '5cc482bc-4d81-4f4e-8d22-2d3d1c436ef0'
} | ConvertTo-Json

Invoke-RestMethod -Uri 'https://hnhaov.xyz/api/activate' -Method Post -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 10
```

Trên PowerShell, phản hồi HTTP lỗi có thể làm lệnh phát sinh exception; đó không phải kết quả xác thực thành công.

## 6. Luồng sử dụng ở client

1. Người dùng nhập key; client đọc mã cài đặt đã lưu.
2. Client gửi `POST /api/activate` qua HTTPS.
3. Client kiểm tra HTTP và parse JSON theo các mục trên.
4. Thành công: dùng `expires` để hiển thị hạn; thất bại: hiển thị lỗi và không cấp quyền cho lần xác thực đó.
5. Khi đăng nhập lại hoặc cần kiểm tra trạng thái mới nhất, gọi lại cùng API với cùng mã cài đặt.

Thu hồi key hoặc khóa tài khoản được phát hiện ở lần kiểm tra server tiếp theo. Server không tự đẩy thông báo tới client đang chạy. Phản hồi hiện không có `serverTime`, nên đồng hồ trên client chỉ nên hỗ trợ hiển thị; quyết định key còn hợp lệ phải dựa vào kết quả kiểm tra server.

## 7. Phân biệt nhận key và kích hoạt

- Trang web cấp key và cho sao chép; thao tác này chưa bắt đầu tính hạn và chưa gắn thiết bị.
- Lượt vượt link chỉ được giữ tối đa **15 phút** để hoàn thành hoặc tiếp tục; đây là hạn của lượt nhận key, khác với hạn sử dụng key.
- Chỉ lần xác thực thành công đầu tiên qua API mới kích hoạt key.
- Nút tiếp tục lượt đang làm không gia hạn lượt vượt link.

## 8. Giới hạn của phiên bản hiện tại

API chỉ trả `expires` hoặc `error`; chưa cấp access token/JWT, chưa có endpoint refresh phiên, chữ ký phản hồi hoặc kiểm tra app ID/build. Mã cài đặt dùng để ràng buộc một key với một cài đặt, không chứng minh thiết bị hay ứng dụng chưa bị chỉnh sửa.

Không đưa tài khoản/mật khẩu admin, token VuotLink hoặc khóa ký riêng vào client. Không ghi key và mã phiên đầy đủ vào log công khai. Lưu một cờ `loggedIn=true` trên máy không thay thế việc kiểm tra trạng thái với server.

Nguồn đối chiếu: `server.mjs`, `keys.mjs`, `public/key-format.mjs`, `claim-flow.mjs`.
