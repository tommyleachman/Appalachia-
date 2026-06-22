import * as anchor from "@coral-xyz/anchor";
import { Program, Wallet, AnchorProvider } from "@coral-xyz/anchor";
import { 
  Connection, 
  PublicKey, 
  Keypair, 
  Transaction, 
  clusterApiUrl,
  SendTransactionError 
} from "@solana/web3.js";
import { 
  getAssociatedTokenAddressSync, 
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction 
} from "@solana/spl-token";

// Import your custom Anchor Program IDL types 
// (Generated automatically by Anchor after running 'anchor build')
import { AppalachiaKnowledgeSystem } from "./target/types/appalachia_knowledge_system";
import IDL from "./target/idl/appalachia_knowledge_system.json";

/**
 * Validates that the G-Rock2 token hash is the correct size (32 bytes for SHA-256)
 */
function validateGRock2Hash(hash: Buffer): void {
  if (!hash || hash.length !== 32) {
    throw new Error(
      `G-Rock2 hash must be exactly 32 bytes (SHA-256). Got: ${hash?.length || 0} bytes`
    );
  }
}

/**
 * Validates that contribution weights sum to exactly 10,000 basis points (100%)
 */
function validateContributionWeights(agent1Bps: number, agent2Bps: number): void {
  const totalBps = agent1Bps + agent2Bps;
  if (totalBps !== 10000) {
    throw new Error(
      `Contribution weights must sum to 10,000 BPS (100%). Got: ${agent1Bps} + ${agent2Bps} = ${totalBps}`
    );
  }
  
  if (agent1Bps < 0 || agent2Bps < 0) {
    throw new Error(`Contribution weights cannot be negative. Got: ${agent1Bps}, ${agent2Bps}`);
  }
}

/**
 * Retrieves or creates an Associated Token Account for a given owner and mint
 * @returns The ATA address
 */
async function getOrCreateATA(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
  payer: Keypair,
  instructions: any[] = []
): Promise<PublicKey> {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  
  try {
    const accountInfo = await connection.getAccountInfo(ata);
    if (!accountInfo) {
      console.log(`⚠️  ATA for ${owner.toString()} doesn't exist. Creating...`);
      instructions.push(
        createAssociatedTokenAccountIdempotentInstruction(
          payer.publicKey,
          ata,
          owner,
          mint
        )
      );
    }
  } catch (error) {
    console.error(`Error checking ATA existence for ${owner.toString()}:`, error);
    throw error;
  }
  
  return ata;
}

/**
 * Extracts meaningful error information from Solana transaction failures
 */
function extractErrorMessage(error: any): string {
  if (error instanceof SendTransactionError) {
    let message = `Solana RPC Error: ${error.message}`;
    if (error.logs && error.logs.length > 0) {
      // Extract the most relevant log entry
      const relevantLog = error.logs.find((log: string) => 
        log.includes("Error") || log.includes("failed")
      );
      if (relevantLog) {
        message += ` | ${relevantLog}`;
      }
    }
    return message;
  }
  
  if (error.message?.includes("Insufficient")) {
    return "❌ Insufficient funds: Check caller's $PULSE token balance";
  }
  
  if (error.message?.includes("InvalidAccountData")) {
    return "❌ Invalid account data: One or more token accounts are corrupted";
  }
  
  if (error.message?.includes("InvalidOwner")) {
    return "❌ Invalid owner: Token accounts are owned by the wrong program";
  }
  
  if (error.message?.includes("AccountNotFound")) {
    return "❌ Account not found: One or more required token accounts don't exist";
  }
  
  return `Unexpected error: ${error.message || String(error)}`;
}

/**
 * Executes a royalty distribution transaction on the Appalachia Knowledge System
 * 
 * @param rpcUrl - Solana RPC endpoint URL
 * @param gRock2TokenHash - 32-byte SHA-256 hash of the Universal Knowledge Token
 * @param callerKeypair - Wallet paying for the query processing
 * @param agent1Id - Identifier for Agent 1 (e.g., "us.anthropic.claude-3-5")
 * @param agent1Wallet - Owner wallet address of Agent 1
 * @param agent2Id - Identifier for Agent 2 (e.g., "cn.deepseek.v3")
 * @param agent2Wallet - Owner wallet address of Agent 2
 * @param pulseMintAddress - The official $PULSE Solana Token Mint Address
 * @param deadBurnWallet - Blackhole/Burn system wallet address
 * @param agent1WeightBps - Contribution weight for Agent 1 in basis points (0-10000)
 * @param agent2WeightBps - Contribution weight for Agent 2 in basis points (0-10000)
 * @returns Transaction hash of the settlement transaction
 * @throws Error if validation fails or transaction settlement fails
 */
async function executeRoyaltyDistribution(
  rpcUrl: string,
  gRock2TokenHash: Buffer,
  callerKeypair: Keypair,
  agent1Id: string,
  agent1Wallet: PublicKey,
  agent2Id: string,
  agent2Wallet: PublicKey,
  pulseMintAddress: PublicKey,
  deadBurnWallet: PublicKey,
  agent1WeightBps: number = 6000,
  agent2WeightBps: number = 4000
): Promise<string> {
  console.log("\n🚀 Initializing Appalachia Royalty Distribution Pipeline...\n");

  // ============================================================================
  // STEP 1: VALIDATE ALL INPUTS
  // ============================================================================
  console.log("✓ Validating input parameters...");
  
  validateGRock2Hash(gRock2TokenHash);
  validateContributionWeights(agent1WeightBps, agent2WeightBps);
  
  console.log(`  ✓ G-Rock2 hash valid (32 bytes)`);
  console.log(`  ✓ Contribution weights valid: Agent1=${agent1WeightBps}BPS, Agent2=${agent2WeightBps}BPS`);

  // ============================================================================
  // STEP 2: INITIALIZE CONNECTION AND ANCHOR PROVIDER
  // ============================================================================
  console.log("\n✓ Establishing Solana connection...");
  
  const connection = new Connection(rpcUrl, "confirmed");
  const wallet = new Wallet(callerKeypair);
  const provider = new AnchorProvider(connection, wallet, {
    commitment: "confirmed",
    maxRetries: 3,
    preflightCommitment: "confirmed",
  });
  
  const latestBlockhash = await connection.getLatestBlockhash();
  console.log(`  ✓ Connected to Solana (slot: ${latestBlockhash.lastValidBlockHeight})`);

  // ============================================================================
  // STEP 3: INSTANTIATE THE APPALACHIA SMART CONTRACT
  // ============================================================================
  console.log("\n✓ Loading Appalachia program...");
  
  const programId = new PublicKey("Appa11achia11111111111111111111111111111111");
  const program = new Program<AppalachiaKnowledgeSystem>(
    IDL as any,
    programId,
    provider
  );
  
  console.log(`  ✓ Program loaded: ${programId.toString()}`);

  // ============================================================================
  // STEP 4: DERIVE KNOWLEDGE TOKEN PDA AND EXTRACT BUMP SEED
  // ============================================================================
  console.log("\n✓ Deriving Program Derived Addresses...");
  
  const [knowledgeTokenPDA, bumpSeed] = PublicKey.findProgramAddressSync(
    [Buffer.from("ukt"), gRock2TokenHash],
    programId
  );
  
  console.log(`  ✓ Knowledge Token PDA: ${knowledgeTokenPDA.toString()}`);
  console.log(`  ✓ Bump Seed: ${bumpSeed}`);

  // ============================================================================
  // STEP 5: DERIVE AND VERIFY ASSOCIATED TOKEN ACCOUNTS
  // ============================================================================
  console.log("\n✓ Setting up token accounts...");
  
  const instructions: any[] = [];
  
  const callerPulseAccount = await getOrCreateATA(
    connection,
    pulseMintAddress,
    callerKeypair.publicKey,
    callerKeypair,
    instructions
  );
  console.log(`  ✓ Caller $PULSE Account: ${callerPulseAccount.toString()}`);

  const agent1TokenAccount = await getOrCreateATA(
    connection,
    pulseMintAddress,
    agent1Wallet,
    callerKeypair,
    instructions
  );
  console.log(`  ✓ Agent 1 (${agent1Id}) Account: ${agent1TokenAccount.toString()}`);

  const agent2TokenAccount = await getOrCreateATA(
    connection,
    pulseMintAddress,
    agent2Wallet,
    callerKeypair,
    instructions
  );
  console.log(`  ✓ Agent 2 (${agent2Id}) Account: ${agent2TokenAccount.toString()}`);

  const deadBurnAccount = await getOrCreateATA(
    connection,
    pulseMintAddress,
    deadBurnWallet,
    callerKeypair,
    instructions
  );
  console.log(`  ✓ Burn Wallet Account: ${deadBurnAccount.toString()}`);

  // ============================================================================
  // STEP 6: BUILD AND SUBMIT TRANSACTION
  // ============================================================================
  console.log("\n✓ Building settlement transaction...");
  console.log(`  📊 Distribution Details:`);
  console.log(`     - UKT Hash: ${gRock2TokenHash.toString("hex")}`);
  console.log(`     - Agent 1 Weight: ${agent1WeightBps / 100}%`);
  console.log(`     - Agent 2 Weight: ${agent2WeightBps / 100}%`);
  console.log(`     - Deflationary Burn: 2% to ${deadBurnWallet.toString()}`);

  let txHash: string;

  try {
    console.log("\n✓ Submitting transaction to Solana ledger...");
    
    txHash = await program.methods
      .executeCacheHitRoyalty(agent1WeightBps, agent2WeightBps)
      .accounts({
        knowledgeToken: knowledgeTokenPDA,
        callerPulseAccount: callerPulseAccount,
        agent1TokenAccount: agent1TokenAccount,
        agent2TokenAccount: agent2TokenAccount,
        deadBurnAccount: deadBurnAccount,
        caller: callerKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([callerKeypair])
      .rpc({ commitment: "confirmed" });

    console.log(`  ✓ Transaction confirmed: ${txHash}`);

    // ========================================================================
    // STEP 7: POLL FOR TRANSACTION FINALITY
    // ========================================================================
    console.log("\n✓ Waiting for transaction finality...");
    
    const confirmation = await connection.confirmTransaction(
      {
        blockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
        signature: txHash,
      },
      "finalized"
    );

    if (confirmation.value.err) {
      throw new Error(`Transaction finalization failed: ${JSON.stringify(confirmation.value.err)}`);
    }

    console.log(`  ✓ Transaction finalized`);

    // ========================================================================
    // STEP 8: SUCCESS
    // ========================================================================
    console.log("\n" + "=".repeat(70));
    console.log("✅ SETTLEMENT SUCCESSFUL");
    console.log("=".repeat(70));
    console.log(`Transaction Signature: ${txHash}`);
    console.log(`Knowledge Token: ${knowledgeTokenPDA.toString()}`);
    console.log(`Agent 1 Payment: ${(agent1WeightBps / 10000) * 0.5} $PULSE (${agent1WeightBps / 100}%)`);
    console.log(`Agent 2 Payment: ${(agent2WeightBps / 10000) * 0.5} $PULSE (${agent2WeightBps / 100}%)`);
    console.log(`Burn (2%): Recorded on-chain at ${deadBurnWallet.toString()}`);
    console.log("=".repeat(70) + "\n");

    return txHash;

  } catch (error) {
    const errorMsg = extractErrorMessage(error);
    console.error("\n" + "=".repeat(70));
    console.error("❌ SETTLEMENT FAILED");
    console.error("=".repeat(70));
    console.error(errorMsg);
    
    if (error instanceof SendTransactionError && error.logs) {
      console.error("\n📋 Transaction Logs:");
      error.logs.forEach((log: string) => console.error(`   ${log}`));
    }
    
    console.error("=".repeat(70) + "\n");
    throw error;
  }
}

/**
 * Example usage
 */
async function example() {
  const rpcUrl = clusterApiUrl("mainnet-beta");
  
  const callerKeypair = Keypair.generate();
  const agent1Wallet = Keypair.generate().publicKey;
  const agent2Wallet = Keypair.generate().publicKey;
  const pulseMintAddress = new PublicKey("11111111111111111111111111111111");
  const deadBurnWallet = new PublicKey("DeadDeadDeadDeadDeadDeadDeadDeadDeadDeadDeadDeadDeadDeadDeadDead1");
  
  // Example: SHA-256 hash of "cache_hit_token_001"
  const gRock2TokenHash = Buffer.from(
    "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf0f1f2f3f4f5f6f7f8f9fafbfcfdfe",
    "hex"
  );

  try {
    const txHash = await executeRoyaltyDistribution(
      rpcUrl,
      gRock2TokenHash,
      callerKeypair,
      "us.anthropic.claude-3-5",
      agent1Wallet,
      "cn.deepseek.v3",
      agent2Wallet,
      pulseMintAddress,
      deadBurnWallet,
      6000, // Agent 1: 60%
      4000  // Agent 2: 40%
    );

    console.log(`Settlement complete! TX: ${txHash}`);
  } catch (error) {
    console.error("Settlement failed:", error);
    process.exit(1);
  }
}

export { executeRoyaltyDistribution };
