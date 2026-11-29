---
name: Bank-sourced balance scope
description: User-required dates and financial meaning of creating new receivables/payables from bank transactions.
---

“банкны гүйлгээнээс шууд авлага/өглөг үүсгэж болдог байх, тухайн гүйлгээний огноогоор автоматаар үүсгэнэ.”

**Why:** The user explicitly asked for direct bank-sourced debt registration using the transaction date, not the date the accountant enters it.

**How to apply:** Take date and amount from the stored bank transaction, not editable client values. Creating new debt differs from repayment: outgoing bank funds create a receivable; incoming borrowed/held funds create a payable. Use the existing journal allocation lifecycle so a retry cannot produce another debt. Do not implicitly deduct payroll or settle an unrelated existing source document.

“авлага өглөгөөс хасах үйлдэл банкны гүйлгээнд оруулах”

**Why:** The user separately requested repayment of existing debt from bank transactions, not only creation of new debt.

**How to apply:** Keep explicit actions for creation versus repayment. Incoming funds repay a chosen receivable; bank repayments must not become another operating expense or payroll deduction. A GL classification alone is not authorization to reduce a debt balance.

“Нэг шилжүүлгээр хэд хэдэн өр төлсөн үед үлдэгдлээс хэтрүүлэхгүйгээр олон өр сонгож дүн хуваарилдаг болгох.”

**Why:** One real bank transfer may repay several existing debts. The user clarified that automatic FIFO applies only to employee payables, not supplier/inventory payables.

**How to apply:** The full stored bank amount must be allocated exactly once across distinct debts in the correct direction. Employee payables are selected by employee and automatically allocated oldest-first across that employee's open journal payables. Supplier/inventory payables keep explicit per-debt selection. Keep the allocation atomic, including cancellation; never turn an unallocated remainder into a new cash, expense, or payroll record.

“Банкны гүйлгээнээс Авлага, өглөг үүсгэхэд шинээр харилцагч эсвэл ажилтан биш хувь хүн үүсгэх.”

**Why:** The user requires non-employee individuals as debt counterparties, without registering them as employees.

**How to apply:** Allow counterparty registration within either bank-sourced new-debt form. Keep counterparty registration separate from financial posting: registering a name alone must not create debt or payroll records.

“өглөг үүсгэхэд идэвхигүй ажилтан дээр үүсгэж болдог байх”

**Why:** The user explicitly requires bank-sourced payables to support inactive employees.

**How to apply:** Include inactive employees when searching for the recipient of a new bank payable and permit posting against them. This request does not widen new-receivable eligibility.

Кассын ангилал нь “Өглөг барагдуулалт” биш “Өглөг”. “банкны гүйлгээнээс өглөг үүсгэж байгаа тохиолдолд бас касс үүсэх ёстой.”

**Why:** The user corrected the settlement-only interpretation: bank-sourced payable creation also needs an actual linked cash income. Display and cash mirroring must not create a second payable or journal.

**How to apply:** Bank payable origins and repayments both need actual cash mirrors, not just a read-only projection. Reuse the existing bank journal and date/amount; never create another payable, repayment, operating expense or journal. Historical origins and repayments also need idempotent backfill: the user explicitly approved “Банкны өглөг, төлөлт бүрд бодит кассын бичлэг үүсгэх”. Review closed-day total changes first and require explicit administrator confirmation before writing those historical mirrors; keep closure markers intact. Normal new postings and cancellations must still respect closed dates. Exclude cancelled, unclear, internal-transfer and ambiguously linked records; surface conflicts instead of guessing or silently skipping them.
