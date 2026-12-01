# Ghi chung

PWA ghi chú tiếng Việt dùng chung trên Android và iPhone. Giao diện được lưu tĩnh, còn ghi chú đồng bộ qua Supabase Realtime.

## Thiết lập một lần

1. Tạo một project Supabase miễn phí.
2. Trong SQL Editor, chạy nội dung `supabase/schema.sql`.
3. Sao chép Project URL và publishable key (hoặc anon key) vào `config.js`. Không đặt `service_role` key trong ứng dụng.
4. Đưa thư mục này lên dịch vụ hosting static có HTTPS (ví dụ Cloudflare Pages, Netlify hoặc Vercel).
5. Mở địa chỉ app trên Android bằng Chrome hoặc iPhone bằng Safari; có thể thêm app vào màn hình chính từ menu chia sẻ/cài đặt trình duyệt.

> Không có đăng nhập hay mã truy cập. Bất kỳ ai có địa chỉ app đều có thể đọc, thêm, sửa và xóa toàn bộ ghi chú. Chỉ dùng cho nội dung bạn chấp nhận để lộ nếu link bị chia sẻ.

## Chạy thử trên máy tính

Cần Node.js 18 trở lên. Không cần cài package:

```powershell
node server.mjs
```

Mở `http://localhost:4173`. Cần điền cấu hình Supabase ở `config.js`. Để mở từ điện thoại trong cùng Wi-Fi khi thử nghiệm, dùng địa chỉ LAN của máy tính; cài PWA và service worker cần HTTPS (hoặc localhost trên chính thiết bị).