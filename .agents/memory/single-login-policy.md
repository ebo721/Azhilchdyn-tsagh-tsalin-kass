---
name: Single login policy
description: Owner-selected behavior when one account signs in on another device.
---

Нэг нэвтрэх нэрээр олон төхөөрөмжөөс зэрэг ашиглахгүй. Өөр төхөөрөмжөөс амжилттай нэвтрэхэд хуучин төхөөрөмжөөс автоматаар гаргана.

**Why:** The user explicitly chose “Хуучин төхөөрөмжөөс автоматаар гаргах” rather than blocking the new login.

**How to apply:** Enforce per account, not per role or IP. Preserve independent access for different accounts sharing a role. Failed credentials must not disconnect an existing login.
