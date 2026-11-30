---
name: Inventory payments from employee receivables
description: Employee-funded inventory and supply purchases reduce existing receivables rather than generating a second cash expense.
---

Ажилтан руу шилжүүлсэн мөнгө авлага болсон бөгөөд тэр мөнгөөр компанид бараа материал, хангамжийн материал авсан бол худалдан авалтын төлбөрөөс уг авлагыг хаана. Хэсэгчлэн хааж, үлдсэн төлбөрийг дараа төлөх боломжтой байна.

**Why:** The user explicitly requested employee-advance clearing and chose partial settlement with later payment of the remainder. The original transfer already moved money; clearing it must not create another bank or cash expense.

**How to apply:** Treat receivable clearing as noncash inventory recognition, not a new disbursement or payroll deduction. Combine active clearings with actual bank payments when presenting the purchase's paid amount and outstanding balance. Cancellation restores the employee receivable. Require explicit source selection, serialize shared balances, and protect source-backed journals against independent changes that would detach the clearing from the purchase.

Худалдан авалтын төлбөр холбоход өмнөх болон дараах саруудын банкны гүйлгээг мөн харуулж, зөвхөн бараа материал гэж сонгогдсон гүйлгээг жагсаана.

**Why:** The user explicitly removed the date/month restriction and limited this picker to inventory-classified bank transactions.

**How to apply:** Filter by the assigned inventory/supply GL account, not words in the bank description. Do not silently restrict the picker to a date window or its ten highest-ranked results.

An inventory-classified bank payment awaiting purchase registration is still available for purchase payment linking, even though its cash and journal have already posted.

**Why:** Excluding every journaled or cash-linked bank row hid valid pending payments. Pending financial recognition is not evidence that another purchase has consumed the payment.

**How to apply:** Distinguish pending-registration provenance from a payment already assigned to a purchase. Reuse and reassign the pending cash and journal atomically, including when paying the remainder after receivable clearing; never issue a second disbursement or journal.
