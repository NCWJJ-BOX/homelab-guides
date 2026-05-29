# Windows 11 OOBE Bypass

Bypass network requirement และ Microsoft account ระหว่าง setup Windows 11

## Steps

### 1. เปิด Command Prompt

ในหน้า OOBE (Out-of-Box Experience):

```
Shift + F10
```

### 2. Bypass Network Requirement

```cmd
OOBE\BYPASSNRO
```

เครื่องจะ restart กลับหน้า OOPE แต่จะมีตัวเลือก "I don't have internet"

### 3. Bypass Microsoft Account

ถ้าต้องการใช้ local account แทน Microsoft account:

```cmd
start ms-cxh:localonly
```

## Notes

- `OOBE\BYPASSNRO`: ใช้ได้กับ Windows 11 ทุก version
- `ms-cxh:localonly`: เปิดหน้า local account setup โดยตรง
- ใช้ตอน clean install เท่านั้น — ไม่กระทบ activation
