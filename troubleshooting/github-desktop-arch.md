# GitHub Desktop บน Arch Linux

แก้ปัญหา "The name is not activatable" เมื่อรัน GitHub Desktop บน Arch Linux

## Problem

```
The name is not activatable
```

GitHub Desktop ไม่สามารถ start ได้ เนื่องจากขาด D-Bus services ที่จำเป็น

## Root Cause

GitHub Desktop (Electron app) พยายามเรียก D-Bus service `org.freedesktop.secrets` สำหรับ keyring แต่ service ไม่ทำงานหรือไม่มีในระบบ

ขาด packages: `libsecret`, `gnome-keyring`

## Fix

```bash
sudo pacman -S libsecret gnome-keyring
```

เรียบร้อย — GitHub Desktop จะทำงานได้ทันที

## Verification

```bash
github-desktop --version
```

## Alternative

ถ้ายังมีปัญหา ลองใช้ Flatpak:

```bash
flatpak install flathub io.github.shiftey.Desktop
flatpak run io.github.shiftey.Desktop
```

## Notes

- ปัญหานี้เกิดจาก Electron apps บน Arch Linux ต้องการ `org.freedesktop.secrets` D-Bus service
- `libsecret` + `gnome-keyring` ให้ service นี้
- ไม่จำเป็นต้องใช้ GNOME เป็น DE หลัก — แค่ติดตั้ง packages เท่านั้น
