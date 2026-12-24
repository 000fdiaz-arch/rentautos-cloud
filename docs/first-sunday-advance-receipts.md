# First-Sunday advances and receipts

A daily client's firstSundayChargedAt can identify a Sunday reserved by an advance before that Sunday's charge has been processed. A reserved date remains eligible until lastChargeDate reaches it; only that Sunday is eligible. An explicit reservation is kept when the advance increases the paid-installment count beyond seven. The existing paid-installment limit still applies when no Sunday has been reserved.

Automatic accrual and cash closing consume the reserved advance once. Searching beyond an advance-covered Sunday excludes later Sundays. Historical receipt debt reconstruction keeps its existing exclusion of already-paid Sundays. Both receipt formats use the stored remaining-installment snapshot.

For a Saturday payment of $250 split into $200 deposit, $17 half-Saturday and $33 rent, the receipt covers Sunday 13 December 2026 and announces Monday 14 December. The account's first full charge must start on Sunday when the half-Saturday was collected separately. Changing that date is a separate guarded account update; it does not rewrite the payment.

Validation: node tests/first-sunday-advance-receipt-test.cjs. The regression covers registration, both receipt formats, partial and accumulated advances, multiple-week advances, historical exclusions, automatic accrual, cash closing and idempotence.
