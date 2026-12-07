## Why the exploit worked

`has_one = owner` made sure the account passed as `owner` matched the key stored in the vault. But `owner` was an `UncheckedAccount`, so nothing required that account to sign. An attacker could name the real owner's public key, sign only as themselves, and withdraw.

## The fix

```rust
pub owner: Signer<'info>,
```

`Signer` makes Anchor reject the instruction unless that account signed the transaction.

## Takeaway

Matching a key proves **which account** was passed, not **who is calling**. An authority check needs both: the right key (`has_one`) and a signature (`Signer`).
