#!/usr/bin/env node
// Smart Bot CLI — the "prey" we're studying.
//
// Commands:
//   node smart-bot.mjs login <persona_id>       Log a persona into Instagram
//   node smart-bot.mjs run <tag> [--dry-run]    Run active personas against #tag
//   node smart-bot.mjs plan                     Show the 24-hour schedule
//   node smart-bot.mjs personas                 List all 50 personas and their profiles
//   node smart-bot.mjs simulate <tag> [hours]   Simulate N hours of activity (dry-run, for analysis)

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildPersonas } from "./personas.mjs";
import {
  buildBatches,
  humanDelay,
  batchGap,
} from "./scheduler.mjs";
import { buildSessionPlan, buildDecoyPlan } from "./decoy.mjs";
import { runPersonaSession, saveFullLog } from "./engine.mjs";

const DIR = process.env.DATA_DIR ?? import.meta.dirname;
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const personas = buildPersonas();
const [cmd, ...args] = process.argv.slice(2);

if (!cmd) {
  console.log(`
Smart Bot — Instagram fake engagement simulator (for detection research)

Commands:
  login <persona_id>       Open Chrome to log in a persona (e.g. persona_00)
  run <tag> [--dry-run]    Run currently-active personas against #tag
  plan                     Show the 24-hour persona schedule
  personas                 List all 25 personas with their profiles
  simulate <tag> [hours]   Dry-run simulation for analysis (default: 24 hours)
  `);
  process.exit(0);
}

// ─── LOGIN ──────────────────────────────────────────────────────
if (cmd === "login") {
  const pid = args[0];
  if (!pid) { console.error("Usage: smart-bot.mjs login <persona_id>"); process.exit(1); }

  const persona = personas.find((p) => p.id === pid);
  if (!persona) { console.error(`Unknown persona: ${pid}`); process.exit(1); }

  const profile = join(DIR, "profiles", pid);
  mkdirSync(profile, { recursive: true });

  const chromeArgs = [
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "https://www.instagram.com/",
  ];

  spawn(CHROME, chromeArgs, { detached: true, stdio: "ignore" }).unref();
  console.log(`Chrome opened for ${pid} (${persona.name}).`);
  console.log("Log in manually, then close the window.");
  process.exit(0);
}

// ─── PERSONAS ───────────────────────────────────────────────────
if (cmd === "personas") {
  console.log("50 Bot Personas:\n");
  for (const p of personas) {
    console.log(`  ${p.id} (${p.name})`);
    console.log(`    Interests: ${p.interests.primary.join(", ")}`);
    console.log(`    Decoys:    ${p.interests.decoys.join(", ")}`);
    console.log(`    Likes/session: ${p.engagement.likesPerSession} | Decoy ratio: ${(p.engagement.decoyRatio * 100).toFixed(0)}%`);
    console.log(`    Passive:   ${p.passive.reelsPerSession} reels, ${(p.passive.browseChance * 100).toFixed(0)}% browse, ${p.passive.exploreScrolls} scrolls`);
    console.log(`    Account:   ${p.account.accountAge}d old, ${p.account.followerCount} followers, ${p.account.postCount} posts`);
    console.log();
  }
  process.exit(0);
}

// ─── PLAN ───────────────────────────────────────────────────────
if (cmd === "plan") {
  const batches = buildBatches(personas);
  console.log(`Batch Plan: ${batches.length} batches, ${personas.length} personas\n`);

  for (const batch of batches) {
    console.log(`── ${batch.id} ── interests: [${batch.interests.join(", ")}]`);
    for (const p of batch.personas) {
      console.log(`    ${p.id} (${p.name}) — likes: ${p.interests.primary.join(", ")} | delay: ${(p.batchDelay / 1000).toFixed(1)}s`);
    }
    console.log();
  }
  process.exit(0);
}

// ─── SIMULATE ───────────────────────────────────────────────────
if (cmd === "simulate") {
  const tag = args[0];
  const hours = parseInt(args[1]) || 24;
  if (!tag) { console.error("Usage: smart-bot.mjs simulate <tag> [hours]"); process.exit(1); }

  console.log(`Simulating ${hours}h of activity against #${tag}...\n`);

  const stats = { totalActions: 0, realLikes: 0, decoyLikes: 0, personas: new Set(), batches: 0 };
  const batches = buildBatches(personas);
  stats.batches = batches.length;

  for (const batch of batches) {
    for (const p of batch.personas) {
      const plan = buildDecoyPlan(p, tag);
      stats.personas.add(p.id);

      for (const step of plan) {
        stats.totalActions++;
        if (step.type === "real") stats.realLikes++;
        else stats.decoyLikes++;
      }
    }
  }

  console.log("Simulation Results:");
  console.log(`  Batches:        ${stats.batches}`);
  console.log(`  Personas used:  ${stats.personas.size}`);
  console.log(`  Total actions:  ${stats.totalActions}`);
  console.log(`  Real likes:     ${stats.realLikes} (${(stats.realLikes / stats.totalActions * 100).toFixed(1)}%)`);
  console.log(`  Decoy likes:    ${stats.decoyLikes} (${(stats.decoyLikes / stats.totalActions * 100).toFixed(1)}%)`);
  console.log(`\n  Decoy ratio:    ${(stats.decoyLikes / stats.totalActions * 100).toFixed(1)}% of all activity is noise`);
  console.log(`  Real signal:    ${(stats.realLikes / stats.totalActions * 100).toFixed(1)}% aimed at #${tag}`);
  console.log(`\nThis is what a defender has to find the needle in.`);
  process.exit(0);
}

// ─── RUN ────────────────────────────────────────────────────────
if (cmd === "run") {
  const tag = args[0];
  const dryRun = args.includes("--dry-run");
  if (!tag) { console.error("Usage: smart-bot.mjs run <tag> [--dry-run]"); process.exit(1); }

  const batches = buildBatches(personas);
  console.log(`${batches.length} batches, ${personas.length} personas`);
  console.log(`Target: #${tag}${dryRun ? " (DRY RUN)" : ""}\n`);

  for (const batch of batches) {
    console.log(`\n── ${batch.id} ── [${batch.personas.map((p) => p.id).join(", ")}]`);

    for (const persona of batch.personas) {
      try {
        await runPersonaSession(persona, tag, dryRun);
      } catch (err) {
        console.error(`[${persona.id}] Fatal: ${err.message}`);
      }
    }

    if (!dryRun && batches.indexOf(batch) < batches.length - 1) {
      const gap = batchGap();
      console.log(`\nWaiting ${(gap / 1000 / 60).toFixed(1)} min before next batch...`);
      await new Promise((r) => setTimeout(r, gap));
    }
  }

  saveFullLog();
  console.log("\nAll batches complete. Activity log saved to logs/");
  process.exit(0);
}

console.error(`Unknown command: ${cmd}`);
process.exit(1);
