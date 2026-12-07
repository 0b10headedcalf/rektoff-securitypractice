## Why the exploit worked

`amount * FEE_BPS / 10_000` rounds down. Any withdrawal below 100 lamports paid a fee of 0, so an owner could empty a large vault in many small withdrawals and the treasury got nothing. Larger amounts were under-charged too: 150 lamports owes 1.5 but paid 1.

## The fix

```rust
let fee = (amount * FEE_BPS).div_ceil(10_000);
```

Rounding up means every withdrawal pays at least its share. Normal withdrawals, where the fee divides evenly, pay exactly the same as before.

## Takeaway

When integer math splits value between parties, choose the rounding direction on purpose, and round in the protocol's favour. Refusing withdrawals that are too small to charge a fee is also a valid fix.
