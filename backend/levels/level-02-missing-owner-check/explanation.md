## Why the exploit worked

`owner: Signer` guaranteed that someone signed, but nothing tied that signer to the vault. A stranger could sign as themselves, pass their own key as `owner`, and drain any vault.

## The fix

```rust
#[account(mut, has_one = owner)]
pub vault: Account<'info, Vault>,
```

`has_one = owner` requires `vault.owner == owner.key()`, so the signer must be the vault's recorded owner.

## Takeaway

This is the mirror image of Level 1. A signature proves **who is calling**, but not that they are **allowed** to touch this account. Check both.
