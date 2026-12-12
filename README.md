# Ghi chung

PWA ghi chú tiếng Việt dùng chung trên Android và iPhone, với giao diện giấy ghi chú mùa Noel và hình tuần lộc minh họa nguyên bản. Mỗi ghi chú có vùng soạn trong khung trang trí, kèm minh họa bên dưới. Giao diện được lưu tĩnh, còn ghi chú đồng bộ qua Supabase Realtime.

## Thiết lập một lần

1. Tạo một project Supabase miễn phí.
2. Trong SQL Editor, chạy nội dung `supabase/schema.sql`. Nếu đã thiết lập app trước đây, chạy lại file này để tạo bảng ảnh, bucket và quyền tải ảnh.
3. Sao chép Project URL và publishable key (hoặc anon key) vào `config.js`. Không đặt `service_role` key trong ứng dụng.
4. Đưa thư mục này lên dịch vụ hosting static có HTTPS (ví dụ Cloudflare Pages, Netlify hoặc Vercel).
5. Mở địa chỉ app trên Android bằng Chrome hoặc iPhone bằng Safari; có thể thêm app vào màn hình chính từ menu chia sẻ/cài đặt trình duyệt.

> Không có đăng nhập hay mã truy cập. Bất kỳ ai có địa chỉ app đều có thể đọc, thêm, sửa và xóa toàn bộ ghi chú. Chỉ dùng cho nội dung bạn chấp nhận để lộ nếu link bị chia sẻ.

Mỗi ghi chú có thể đính kèm nhiều ảnh JPEG, PNG, WebP, GIF, AVIF hoặc HEIC, tối đa 8 MB mỗi ảnh. Kéo ảnh trên tờ giấy để sắp xếp; vị trí được đồng bộ giữa các thiết bị. Ảnh nằm trong bucket công khai và có cùng mức riêng tư với ghi chú.

Có thể ghim nhiều ghi chú lên đầu danh sách, định dạng nội dung bằng font/màu chữ, viết tay trên giấy với undo/redo, và kéo tay nắm trên ảnh để đổi kích thước hoặc xoay. Nút **Ghim ảnh** khóa vị trí, kích thước và góc xoay của toàn bộ ảnh trong note; nhấn lại để mở khóa và chỉnh sửa. Chạy lại `supabase/schema.sql` sau khi cập nhật ứng dụng để thêm các trường và bảng mới.

Có thể dùng bút highlight nét tự do trên giấy và mở lịch sử chỉnh sửa riêng cho từng ghi chú. Nội dung vẫn tự đồng bộ khi đang nhập; lịch sử chỉ ghi tóm tắt thay đổi khi đóng trang và giữ 30 phiên gần nhất cho mỗi ghi chú. Trình duyệt có thể không gửi log nếu bị dừng hoặc gặp sự cố đột ngột. Chạy lại `supabase/schema.sql` để cài đặt quyền và hàm lưu lịch sử.

## Nhạc nền Noel

Trình phát dùng các bản nhạc không lời tự tạo, được lưu cùng website và không có quảng cáo hay dịch vụ phát trực tuyến. Trang không phát nhạc khi vừa mở. Nếu phiên trước đang bật nhạc, nhạc chỉ tiếp tục sau khi bạn chủ động mở trình phát; tùy chọn bật/tắt và âm lượng chỉ lưu trên trình duyệt hiện tại. Khi bật lặp bài, bài hiện tại được ưu tiên phát lại thay vì chọn bài ngẫu nhiên khi kết thúc.

Để thêm bài, đặt tệp `.mp3` (ưu tiên để tương thích rộng) hoặc `.ogg` có quyền phân phối vào thư mục `music/`, rồi thêm `{ title: 'Tên bài hát', src: '/music/ten-bai-hat.mp3' }` vào `music/playlist.js`. Ghi thêm tên tác giả, nguồn và giấy phép khi dùng nhạc bên ngoài. Không dùng URL trang nghe nhạc hoặc URL chèn quảng cáo thay cho tệp âm thanh.

## Chạy thử trên máy tính

Cần Node.js 18 trở lên. Không cần cài package:

```powershell
node server.mjs
```

Mở `http://localhost:4173`. Cần điền cấu hình Supabase ở `config.js`. Để mở từ điện thoại trong cùng Wi-Fi khi thử nghiệm, dùng địa chỉ LAN của máy tính; cài PWA và service worker cần HTTPS (hoặc localhost trên chính thiết bị).
