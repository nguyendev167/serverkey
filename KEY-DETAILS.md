# Chi tiết và chỉnh sửa key

Mỗi key có nút **Chi tiết** trong danh sách seller hoặc trang tài khoản ở admin. URL sử dụng ID số của key. Cột danh sách và tiêu đề trang chỉ hiện `••••` cùng 10 ký tự cuối.

Trang chi tiết hiển thị thời điểm kích hoạt, thời điểm hết hạn và trạng thái gắn thiết bị. Chỉ hiện 8 ký tự cuối của dấu vết thiết bị đã băm. Seller chỉ đọc/sửa key của mình. Admin có thể mở tài khoản cần quản lý rồi sửa key trong tài khoản đó.

## Trạng thái

| Lựa chọn | Hành vi |
| --- | --- |
| Cho phép sử dụng | Cho phép xác thực nếu tài khoản đang hoạt động và key còn hạn. Key chưa kích hoạt vẫn cần lần kích hoạt đầu tiên. |
| Tạm ngưng | Chặn xác thực và các phiên ShareMap của key. Giữ nguyên liên kết thiết bị và thời điểm hết hạn. |
| Thu hồi | Chặn sử dụng và giữ nguyên liên kết thiết bị. Có thể cho phép lại từ trang chi tiết, nhưng key vẫn phải còn hạn hoặc được chỉnh thời gian. |

Thời gian vẫn trôi trong lúc tạm ngưng. Bật lại không tự cộng thêm giờ. Chọn cho phép với key đã hết hạn không tự gia hạn.

## Thời gian sử dụng

Đánh dấu **Đổi thời gian sử dụng**, nhập số giờ nguyên từ 1 đến 8760 rồi lưu.

- Với key đã kích hoạt, thời điểm hết hạn mới bằng thời điểm lưu cộng số giờ nhập. Thời điểm kích hoạt đầu tiên giữ nguyên.
- Với key chưa kích hoạt, chỉ thay số giờ sẽ được cấp ở lần kích hoạt đầu. Việc lưu trang này không kích hoạt key.
- Nội dung key đã cấp giữ nguyên. Nếu đổi một key có chữ `day` sang thời hạn khác, chữ trong mã vẫn giữ nguyên. Xem thời hạn thực tế trên server.

Liên kết thiết bị là thông tin riêng với trạng thái sử dụng. Key thu hồi hoặc hết hạn vẫn hiện **Đã gắn thiết bị** và dấu vết thiết bị nếu liên kết còn tồn tại. Nút **Gỡ thiết bị** vẫn dùng được cho key đó.

## Reset thiết bị

Đánh dấu **Reset thiết bị** để gỡ liên kết hiện có khi lưu. Việc reset giữ nguyên thời điểm hết hạn nếu không chọn đổi giờ. Lần xác thực thành công tiếp theo sẽ gắn với thiết bị gửi yêu cầu. Reset không tự bỏ thu hồi hoặc làm key hết hạn có hiệu lực trở lại. Nếu vừa chọn thu hồi vừa đánh dấu reset, server sẽ lưu trạng thái thu hồi và gỡ thiết bị theo lựa chọn rõ ràng này.

Liên kết đã bị phiên bản trước xóa không tự khôi phục sau khi cập nhật. Nếu cần phục hồi các liên kết cũ, phải đối chiếu dữ liệu gốc hoặc bản sao lưu phù hợp.

## Tên hiển thị

Tên thương hiệu có chữ `CONCAK` được chuẩn hóa thành **HNH MOD** khi đọc hoặc lưu. Khi nâng cấp, server cũng cập nhật tên thương hiệu cũ trong cơ sở dữ liệu nếu gặp giá trị này. Tên tài khoản đăng nhập và mã key đã cấp giữ định danh hiện có.

Nguồn trong hai thư mục được cung cấp không có chữ cũ viết trực tiếp. Quy tắc này xử lý tên thương hiệu động trong dữ liệu. Tên mặc định và nhãn cố định của giao diện dùng HNH MOD.

## Nâng cấp và kiểm tra

Schema mới là phiên bản 6. Khi nâng từ phiên bản 5, server tạo bản sao lưu `seller.before-key-details-<id>.sqlite`, sau đó thêm trạng thái tạm ngưng và ID ổn định. Chạy lại nâng cấp không tạo bản sao lưu trùng cho bước đã hoàn tất.

```powershell
node --test server.test.mjs flows.test.mjs sharemap.test.mjs web-sessions.test.mjs key-details.test.mjs rollback.test.mjs
```

Xem [phương án sửa, repush và quay lại bản trước](PUSH-ROLLBACK.md) trước khi áp dụng lên VPS.
