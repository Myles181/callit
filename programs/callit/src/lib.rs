use anchor_lang::prelude::*;
use anchor_spl::token::{
    self, CloseAccount, Mint, Token, TokenAccount, Transfer,
};

declare_id!("8haqYX2fsG1eRKw4zj3AB5x2Z6BZnEzHnYXZuUsGbVTo");

// ---- Constants (devnet values, configurable) ----
pub const USDC_UNIT: u64 = 1_000_000; // 6 decimals
pub const MIN_STAKE: u64 = USDC_UNIT; // 1 USDC
pub const MAX_STAKE: u64 = 100 * USDC_UNIT; // 100 USDC per person per market
pub const REPORT_WINDOW: i64 = 48 * 60 * 60; // 48h to report after close
pub const QUESTION_MAX: usize = 200;

#[program]
pub mod callit {
    use super::*;

    /// Any signed-in user can open a yes/no market. The resolver (who never
    /// bets) and optional arbiter are named up front, before anyone stakes.
    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: u64,
        question: String,
        close_ts: i64,
        report_secs: i64,
        dispute_secs: i64,
        fee_bps: u16,
        bond_amount: u64,
        resolver: Pubkey,
        arbiter: Option<Pubkey>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(close_ts > now, CallitError::CloseTimeInPast);
        require!(question.len() <= QUESTION_MAX, CallitError::QuestionTooLong);
        require!(fee_bps <= 10_000, CallitError::InvalidFee);
        require!(report_secs > 0 && dispute_secs >= 0, CallitError::InvalidWindow);
        if let Some(arb) = arbiter {
            require!(arb != resolver, CallitError::ResolverIsArbiter);
        }

        let m = &mut ctx.accounts.market;
        m.creator = ctx.accounts.creator.key();
        m.resolver = resolver;
        m.arbiter = arbiter;
        m.mint = ctx.accounts.mint.key();
        m.fee_treasury = ctx.accounts.fee_treasury.key();
        m.market_id = market_id;
        m.question = question;
        m.close_ts = close_ts;
        m.report_secs = report_secs;
        m.report_deadline = close_ts + report_secs;
        m.dispute_secs = dispute_secs;
        m.fee_bps = fee_bps;
        m.bond_amount = bond_amount;
        m.yes_total = 0;
        m.no_total = 0;
        m.state = MarketState::Open;
        m.proposed = Outcome::Unset;
        m.final_outcome = Outcome::Unset;
        m.proposed_at = 0;
        m.disputer = None;
        m.bond_to_disputer = false;
        m.paid_count = 0;
        m.position_count = 0;
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// Stake USDC on one side. You can add to your side but never switch or
    /// withdraw. The resolver and arbiter are barred from betting.
    pub fn place_bet(ctx: Context<PlaceBet>, side: Side, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        let bettor = ctx.accounts.bettor.key();

        require!(m.state == MarketState::Open, CallitError::MarketNotOpen);
        require!(now < m.close_ts, CallitError::BettingClosed);
        require!(bettor != m.resolver, CallitError::ResolverCannotBet);
        if let Some(arb) = m.arbiter {
            require!(bettor != arb, CallitError::ArbiterCannotBet);
        }

        let pos = &mut ctx.accounts.position;
        let is_new = !pos.initialized;
        if is_new {
            pos.market = m.key();
            pos.user = bettor;
            pos.side = side;
            pos.amount = 0;
            pos.paid = false;
            pos.initialized = true;
            pos.bump = ctx.bumps.position;
            m.position_count = m.position_count.checked_add(1).ok_or(CallitError::Overflow)?;
        } else {
            require!(pos.side == side, CallitError::WrongSide);
        }

        let new_total = pos.amount.checked_add(amount).ok_or(CallitError::Overflow)?;
        require!(
            new_total >= MIN_STAKE && new_total <= MAX_STAKE,
            CallitError::StakeOutOfRange
        );

        // Move USDC into the vault.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.bettor_token_account.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.bettor.to_account_info(),
                },
            ),
            amount,
        )?;

        pos.amount = new_total;
        match side {
            Side::Yes => {
                m.yes_total = m.yes_total.checked_add(amount).ok_or(CallitError::Overflow)?
            }
            Side::No => {
                m.no_total = m.no_total.checked_add(amount).ok_or(CallitError::Overflow)?
            }
        }
        Ok(())
    }

    /// The resolver can close betting early (e.g. the event is about to start).
    pub fn lock(ctx: Context<ResolverAction>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.state == MarketState::Open, CallitError::MarketNotOpen);
        require!(ctx.accounts.resolver.key() == m.resolver, CallitError::NotResolver);
        m.close_ts = now;
        m.report_deadline = now + m.report_secs;
        Ok(())
    }

    /// After close, the resolver reports the outcome. A market with an empty
    /// side auto-voids; otherwise it enters the dispute window.
    pub fn report(ctx: Context<ResolverAction>, outcome: Outcome) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.state == MarketState::Open, CallitError::MarketNotOpen);
        require!(ctx.accounts.resolver.key() == m.resolver, CallitError::NotResolver);
        require!(now >= m.close_ts, CallitError::TooEarlyToReport);
        require!(now <= m.report_deadline, CallitError::ReportWindowPassed);
        require!(outcome != Outcome::Unset, CallitError::InvalidOutcome);

        // One side empty -> nothing to win -> void.
        if m.yes_total == 0 || m.no_total == 0 {
            m.state = MarketState::Voided;
            m.final_outcome = Outcome::Void;
            return Ok(());
        }

        m.state = MarketState::Proposed;
        m.proposed = outcome;
        m.proposed_at = now;
        Ok(())
    }

    /// A staker who thinks the reported result is wrong posts a bond and
    /// moves the market to Disputed.
    pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.state == MarketState::Proposed, CallitError::MarketNotProposed);
        require!(
            now <= m.proposed_at + m.dispute_secs,
            CallitError::DisputeWindowPassed
        );
        let pos = &ctx.accounts.position;
        require!(pos.user == ctx.accounts.disputer.key(), CallitError::NotAStaker);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.disputer_token_account.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.disputer.to_account_info(),
                },
            ),
            m.bond_amount,
        )?;

        m.state = MarketState::Disputed;
        m.disputer = Some(ctx.accounts.disputer.key());
        Ok(())
    }

    /// The backup arbiter breaks a tie. Their call becomes final. The bond's
    /// fate is recorded now and paid out at sweep time.
    pub fn arbitrate(ctx: Context<Arbitrate>, outcome: Outcome) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(m.state == MarketState::Disputed, CallitError::MarketNotDisputed);
        let arb = m.arbiter.ok_or(CallitError::MissingArbiter)?;
        require!(ctx.accounts.arbiter.key() == arb, CallitError::NotArbiter);
        require!(outcome != Outcome::Unset, CallitError::InvalidOutcome);

        m.final_outcome = outcome;
        m.state = if outcome == Outcome::Void {
            MarketState::Voided
        } else {
            MarketState::Resolved
        };
        // Disputer was right if the arbiter overturned the proposed result.
        m.bond_to_disputer = outcome != m.proposed;
        Ok(())
    }

    /// Permissionless state transition run by the worker (no funds move here):
    ///  - Proposed + dispute window over  -> Resolved (or Voided if VOID)
    ///  - Disputed + no arbiter            -> Voided (bond returns to disputer)
    ///  - Open + past report deadline      -> Voided (resolver vanished)
    pub fn finalize(ctx: Context<Finalize>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        match m.state {
            MarketState::Proposed => {
                require!(
                    now > m.proposed_at + m.dispute_secs,
                    CallitError::DisputeWindowNotPassed
                );
                m.final_outcome = m.proposed;
                m.state = if m.proposed == Outcome::Void {
                    MarketState::Voided
                } else {
                    MarketState::Resolved
                };
            }
            MarketState::Disputed => {
                require!(m.arbiter.is_none(), CallitError::ArbiterMustAct);
                m.state = MarketState::Voided;
                m.final_outcome = Outcome::Void;
                m.bond_to_disputer = true; // void => disputer made whole
            }
            MarketState::Open => {
                require!(now > m.report_deadline, CallitError::NotFinalizable);
                m.state = MarketState::Voided;
                m.final_outcome = Outcome::Void;
            }
            _ => return Err(CallitError::NotFinalizable.into()),
        }
        Ok(())
    }

    /// Permissionless, but always pays the position's owner. Winners get stake
    /// plus their share of the net losing pool; a void refunds the stake. The
    /// position account is closed and its rent returned to the owner.
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(
            m.state == MarketState::Resolved || m.state == MarketState::Voided,
            CallitError::MarketNotSettleable
        );
        let pos = &ctx.accounts.position;
        require!(!pos.paid, CallitError::AlreadyPaid);
        require!(pos.user == ctx.accounts.owner.key(), CallitError::OwnerMismatch);

        let amount_out: u64 = if m.state == MarketState::Voided {
            pos.amount
        } else {
            let winning = match m.final_outcome {
                Outcome::Yes => Side::Yes,
                Outcome::No => Side::No,
                _ => return Err(CallitError::MarketNotSettleable.into()),
            };
            if pos.side == winning {
                let (w, l) = match winning {
                    Side::Yes => (m.yes_total, m.no_total),
                    Side::No => (m.no_total, m.yes_total),
                };
                winner_payout(pos.amount, w, l, m.fee_bps)?
            } else {
                0
            }
        };

        if amount_out > 0 {
            let seeds: &[&[u8]] = &[
                b"market",
                m.creator.as_ref(),
                &m.market_id.to_le_bytes(),
                std::slice::from_ref(&m.bump),
            ];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.owner_token_account.to_account_info(),
                        authority: m.to_account_info(),
                    },
                    &[seeds],
                ),
                amount_out,
            )?;
        }

        ctx.accounts.position.paid = true;
        m.paid_count = m.paid_count.checked_add(1).ok_or(CallitError::Overflow)?;
        Ok(())
    }

    /// Once every position is paid, send the fee + rounding dust to the
    /// treasury (and refund the dispute bond if owed), then close the vault
    /// and market, returning rent to the creator. The vault ends at exactly 0.
    pub fn sweep(ctx: Context<Sweep>) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(
            m.state == MarketState::Resolved || m.state == MarketState::Voided,
            CallitError::MarketNotSettleable
        );
        require!(m.paid_count == m.position_count, CallitError::NotAllPaid);

        let seeds: &[&[u8]] = &[
            b"market",
            m.creator.as_ref(),
            &m.market_id.to_le_bytes(),
            std::slice::from_ref(&m.bump),
        ];

        // Refund the dispute bond to the disputer if it was owed.
        if m.bond_to_disputer && m.disputer.is_some() {
            let disputer_ta = ctx
                .accounts
                .disputer_token_account
                .as_ref()
                .ok_or(CallitError::MissingDisputerAccount)?;
            require_keys_eq!(
                disputer_ta.owner,
                m.disputer.unwrap(),
                CallitError::OwnerMismatch
            );
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: disputer_ta.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[seeds],
                ),
                m.bond_amount,
            )?;
        }

        // Everything still in the vault (fee + dust + forfeited bond) -> treasury.
        ctx.accounts.vault.reload()?;
        let remaining = ctx.accounts.vault.amount;
        if remaining > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.fee_treasury.to_account_info(),
                        authority: ctx.accounts.market.to_account_info(),
                    },
                    &[seeds],
                ),
                remaining,
            )?;
        }

        // Close the now-empty vault token account, rent -> creator.
        token::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account: ctx.accounts.vault.to_account_info(),
                destination: ctx.accounts.creator.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[seeds],
        ))?;
        Ok(())
    }
}

/// Parimutuel winner payout, in u64 USDC base units.
/// fee = L * fee_bps / 10_000 ; payout = s + s * (L - fee) / W, floored.
/// All intermediate math is u128 to avoid overflow; multiply before divide.
pub fn winner_payout(stake: u64, w: u64, l: u64, fee_bps: u16) -> Result<u64> {
    require!(w > 0, CallitError::Overflow);
    let l = l as u128;
    let fee = l * (fee_bps as u128) / 10_000;
    let l_net = l - fee;
    let s = stake as u128;
    let bonus = s * l_net / (w as u128);
    let out = s + bonus;
    u64::try_from(out).map_err(|_| CallitError::Overflow.into())
}

// ---- Accounts ----

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [b"market", creator.key().as_ref(), &market_id.to_le_bytes()],
        bump
    )]
    pub market: Account<'info, Market>,

    #[account(
        init,
        payer = creator,
        seeds = [b"vault", market.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = market,
    )]
    pub vault: Account<'info, TokenAccount>,

    pub mint: Account<'info, Mint>,

    /// Protocol fee treasury token account (same mint). Stored for sweep.
    #[account(constraint = fee_treasury.mint == mint.key() @ CallitError::InvalidMint)]
    pub fee_treasury: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(mut)]
    pub bettor: Signer<'info>,

    #[account(mut, seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,

    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = bettor,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"pos", market.key().as_ref(), bettor.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,

    #[account(
        mut,
        constraint = bettor_token_account.owner == bettor.key() @ CallitError::OwnerMismatch,
        constraint = bettor_token_account.mint == market.mint @ CallitError::InvalidMint,
    )]
    pub bettor_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ResolverAction<'info> {
    pub resolver: Signer<'info>,
    #[account(mut, seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Dispute<'info> {
    #[account(mut)]
    pub disputer: Signer<'info>,

    #[account(mut, seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,

    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, TokenAccount>,

    #[account(seeds = [b"pos", market.key().as_ref(), disputer.key().as_ref()], bump = position.bump)]
    pub position: Account<'info, Position>,

    #[account(
        mut,
        constraint = disputer_token_account.owner == disputer.key() @ CallitError::OwnerMismatch,
        constraint = disputer_token_account.mint == market.mint @ CallitError::InvalidMint,
    )]
    pub disputer_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Arbitrate<'info> {
    pub arbiter: Signer<'info>,
    #[account(mut, seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    #[account(mut, seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut, seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,

    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [b"pos", market.key().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        close = owner
    )]
    pub position: Account<'info, Position>,

    /// CHECK: validated against position.user; receives the position rent.
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,

    #[account(
        mut,
        constraint = owner_token_account.owner == owner.key() @ CallitError::OwnerMismatch,
        constraint = owner_token_account.mint == market.mint @ CallitError::InvalidMint,
    )]
    pub owner_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Sweep<'info> {
    #[account(
        mut,
        seeds = [b"market", market.creator.as_ref(), &market.market_id.to_le_bytes()],
        bump = market.bump,
        has_one = creator,
        has_one = fee_treasury,
        close = creator
    )]
    pub market: Account<'info, Market>,

    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut, constraint = fee_treasury.mint == market.mint @ CallitError::InvalidMint)]
    pub fee_treasury: Account<'info, TokenAccount>,

    /// CHECK: validated against market.creator; receives rent from closed accounts.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,

    /// Only required when a disputed market owes its bond back to the disputer.
    #[account(mut)]
    pub disputer_token_account: Option<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

// ---- State ----

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub creator: Pubkey,
    pub resolver: Pubkey,
    pub arbiter: Option<Pubkey>,
    pub mint: Pubkey,
    pub fee_treasury: Pubkey,
    pub market_id: u64,
    #[max_len(QUESTION_MAX)]
    pub question: String,
    pub close_ts: i64,
    pub report_secs: i64,
    pub report_deadline: i64,
    pub dispute_secs: i64,
    pub fee_bps: u16,
    pub bond_amount: u64,
    pub yes_total: u64,
    pub no_total: u64,
    pub state: MarketState,
    pub proposed: Outcome,
    pub final_outcome: Outcome,
    pub proposed_at: i64,
    pub disputer: Option<Pubkey>,
    pub bond_to_disputer: bool,
    pub paid_count: u32,
    pub position_count: u32,
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub user: Pubkey,
    pub side: Side,
    pub amount: u64,
    pub paid: bool,
    pub initialized: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum MarketState {
    Open,
    Proposed,
    Disputed,
    Resolved,
    Voided,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Outcome {
    Unset,
    Yes,
    No,
    Void,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Side {
    Yes,
    No,
}

#[error_code]
pub enum CallitError {
    #[msg("Close time must be in the future")]
    CloseTimeInPast,
    #[msg("Question exceeds 200 characters")]
    QuestionTooLong,
    #[msg("Fee basis points out of range")]
    InvalidFee,
    #[msg("Report/dispute window out of range")]
    InvalidWindow,
    #[msg("Resolver and arbiter must be different")]
    ResolverIsArbiter,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Betting is closed")]
    BettingClosed,
    #[msg("The resolver cannot bet")]
    ResolverCannotBet,
    #[msg("The arbiter cannot bet")]
    ArbiterCannotBet,
    #[msg("Total stake must be between 1 and 100 USDC")]
    StakeOutOfRange,
    #[msg("Cannot switch sides")]
    WrongSide,
    #[msg("Signer is not the resolver")]
    NotResolver,
    #[msg("Too early to report; betting still open")]
    TooEarlyToReport,
    #[msg("Report window has passed")]
    ReportWindowPassed,
    #[msg("Invalid outcome")]
    InvalidOutcome,
    #[msg("Market is not in the Proposed state")]
    MarketNotProposed,
    #[msg("Dispute window has passed")]
    DisputeWindowPassed,
    #[msg("Dispute window has not passed yet")]
    DisputeWindowNotPassed,
    #[msg("Signer holds no position in this market")]
    NotAStaker,
    #[msg("Signer is not the arbiter")]
    NotArbiter,
    #[msg("Market has no arbiter")]
    MissingArbiter,
    #[msg("Market is not disputed")]
    MarketNotDisputed,
    #[msg("Arbiter must act on this disputed market")]
    ArbiterMustAct,
    #[msg("Market cannot be finalized yet")]
    NotFinalizable,
    #[msg("Market is not settleable")]
    MarketNotSettleable,
    #[msg("Position already paid")]
    AlreadyPaid,
    #[msg("Not all positions have been paid")]
    NotAllPaid,
    #[msg("Token account owner mismatch")]
    OwnerMismatch,
    #[msg("Token account mint mismatch")]
    InvalidMint,
    #[msg("Disputer token account required for bond refund")]
    MissingDisputerAccount,
    #[msg("Arithmetic overflow")]
    Overflow,
}
