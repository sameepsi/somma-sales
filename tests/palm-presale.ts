import * as anchor from "@project-serum/anchor";
import { Program } from "@project-serum/anchor";
import { MonsterPresale } from "../target/types/monster_presale";
import { PublicKey, Keypair, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createMint, mintTo, getAssociatedTokenAddress } from "@solana/spl-token";
import assert from "assert";

describe("solana-presale-token-program", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.MonsterPresale as Program<MonsterPresale>;
  const authority = provider.wallet.publicKey;
  let tokenMint: PublicKey;
  let tokenVault: PublicKey;
  let presalePda: PublicKey;
  let quoteVaultPda: PublicKey;
  let contributor: Keypair;
  let buyerPda: PublicKey;
  let userTokenAccount: PublicKey;
  const price = 100_000_000; // 0.1 SOL per token
  const softCap = 1_000_000_000; // 1 SOL
  const hardCap = 100_000_000_000; // 100 SOL
  const maxTokenPerBuyer = 100_000_000_000; // 100 tokens * 10^9
  const depositAmount = 1_000_000_000_000; // 1,000 tokens * 10^9
  const quoteSolAmount = 1_000_000_000; // 1 SOL

  before(async () => {
    try {
      // Fund authority
      await provider.connection.requestAirdrop(authority, 10 * LAMPORTS_PER_SOL);
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Create test token mint
      tokenMint = await createMint(
          provider.connection,
          provider.wallet.signer, // Use signer instead of payer
          authority,
          null,
          9
      );

      // Compute PDAs
      [presalePda] = anchor.web3.PublicKey.findProgramAddressSync(
          [Buffer.from("presale"), authority.toBuffer(), tokenMint.toBuffer()],
          program.programId
      );
      [quoteVaultPda] = anchor.web3.PublicKey.findProgramAddressSync(
          [Buffer.from("quote_vault"), presalePda.toBuffer()],
          program.programId
      );
      tokenVault = await getAssociatedTokenAddress(tokenMint, presalePda, true);
      contributor = Keypair.generate();
      [buyerPda] = anchor.web3.PublicKey.findProgramAddressSync(
          [Buffer.from("buyer"), presalePda.toBuffer(), contributor.publicKey.toBuffer()],
          program.programId
      );
      userTokenAccount = await getAssociatedTokenAddress(tokenMint, contributor.publicKey);

      // Fund contributor
      await provider.connection.requestAirdrop(contributor.publicKey, 5 * LAMPORTS_PER_SOL);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    } catch (err) {
      console.error("Before hook error:", err);
      throw err;
    }
  });

  it("Creates presale", async () => {
    try {
      const startTime = Math.floor(Date.now() / 1000) + 10;
      const endTime = startTime + 3600;

      await program.methods
          .createPresale(
              tokenMint,
              new anchor.BN(price),
              new anchor.BN(softCap),
              new anchor.BN(hardCap),
              new anchor.BN(maxTokenPerBuyer),
              new anchor.BN(startTime),
              new anchor.BN(endTime)
          )
          .accounts({
            presale: presalePda,
            authority,
            tokenMint,
            tokenVault,
            quoteVault: quoteVaultPda,
            tokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .rpc();

      const presaleAccount = await program.account.presale.fetch(presalePda);
      assert.equal(presaleAccount.authority.toBase58(), authority.toBase58());
      assert.equal(presaleAccount.price.toNumber(), price);
      assert.equal(presaleAccount.softCap.toNumber(), softCap);
      assert.equal(presaleAccount.hardCap.toNumber(), hardCap);
    } catch (err) {
      console.error("Create presale error:", err);
      throw err;
    }
  });

  it("Deposits tokens", async () => {
    try {
      const authorityTokenAccount = await getAssociatedTokenAddress(tokenMint, authority);
      await mintTo(
          provider.connection,
          provider.wallet.signer,
          tokenMint,
          authorityTokenAccount,
          authority,
          depositAmount
      );

      await program.methods
          .depositToken(new anchor.BN(depositAmount))
          .accounts({
            presale: presalePda,
            tokenMint,
            tokenVault,
            authorityTokenAccount,
            authority,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc();

      const vaultBalance = await provider.connection.getTokenAccountBalance(tokenVault);
      assert.equal(vaultBalance.value.amount, depositAmount.toString());
    } catch (err) {
      console.error("Deposit tokens error:", err);
      throw err;
    }
  });

  it("Buys tokens", async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      await program.methods
          .buyToken(new anchor.BN(quoteSolAmount))
          .accounts({
            presale: presalePda,
            quoteVault: quoteVaultPda,
            buyer: contributor.publicKey,
            buyerInfo: buyerPda,
            systemProgram: SystemProgram.programId,
          })
          .signers([contributor])
          .rpc();

      const presaleAccount = await program.account.presale.fetch(presalePda);
      assert.equal(presaleAccount.totalSolRaised.toNumber(), quoteSolAmount);
      const buyerAccount = await program.account.buyerInfo.fetch(buyerPda);
      assert.equal(buyerAccount.solContributed.toNumber(), quoteSolAmount);
    } claimToken(err) {
      console.error("Buy token error:", err);
      throw err;
    }
  });

  it("Claims tokens", async () => {
    try {
      const startTime = Math.floor(Date.now() / 1000) + 10;
      await provider.connection.setTimestamp(startTime + 3600 + 1);

      await program.methods
          .claimToken()
          .accounts({
            presale: presalePda,
            tokenMint,
            tokenVault,
            buyer: contributor.publicKey,
            buyerInfo: buyerPda,
            buyerTokenAccount: userTokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([contributor])
          .rpc();

      const userTokenBalance = await provider.connection.getTokenAccountBalance(userTokenAccount);
      assert.equal(userTokenBalance.value.amount, "10000000000"); // 10 tokens * 10^9
    } catch (err) {
      console.error("Claim tokens error:", err);
      throw err;
    }
  });

  it("Withdraws SOL", async () => {
    try {
      const initialBalance = await provider.connection.getBalance(authority);

      await program.methods
          .withdrawSol()
          .accounts({
            presale: presalePda,
            quoteVault: quoteVaultPda,
            authority,
            systemProgram: SystemProgram.programId,
          })
          .rpc();

      const finalBalance = await provider.connection.getBalance(authority);
      assert(finalBalance > initialBalance, "Balance should increase after SOL withdrawal");
    } catch (err) {
      console.error("Withdraw SOL error:", err);
      throw err;
    }
  });

  it("Withdraws unsold tokens", async () => {
    try {
      const authorityTokenAccount = await getAssociatedTokenAddress(tokenMint, authority);
      const initialBalance = await provider.connection.getTokenAccountBalance(authorityTokenAccount);

      await program.methods
          .withdrawToken()
          .accounts({
            presale: presalePda,
            tokenMint,
            tokenVault,
            authorityTokenAccount,
            authority,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc();

      const finalBalance = await provider.connection.getTokenAccountBalance(authorityTokenAccount);
      assert(finalBalance.value.uiAmount > initialBalance.value.uiAmount, "Token balance should increase");
    } catch (err) {
      console.error("Withdraw tokens error:", err);
      throw err;
    }
  });
});