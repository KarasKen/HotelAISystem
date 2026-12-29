import assert from "node:assert/strict";
import { DuplexGate, mergeUtterance, type FrameEnergy } from "../src/voice/duplexGate.ts";

function energy(rms: number, vol = rms / 32768): FrameEnergy {
  return { rms, vol };
}

function push(gate: DuplexGate, sample: FrameEnergy, now: number, times: number) {
  let decision: "none" | "barge" = "none";
  for (let i = 0; i < times; i++) {
    const next = gate.pushEnergy(sample, now + i * 32);
    if (next === "barge") decision = next;
  }
  return decision;
}

// 出声前的响动不打断，也不把地板抬死，护窗结束后人声仍能打断
{
  const gate = new DuplexGate();
  gate.armPlayback();
  assert.equal(push(gate, energy(20000), 0, 10), "none");
  gate.markAudible(1_000);
  assert.equal(push(gate, energy(120), 1_000, 25), "none");
  assert.equal(push(gate, energy(8000), 1_000 + 800, 8), "barge");
}

// 护窗把 TTS 残余学进地板，同样响度出了护窗也不打断；明显更响的人声可以
{
  const echo = new DuplexGate();
  echo.armPlayback();
  echo.markAudible(0);
  assert.equal(push(echo, energy(6000), 0, 25), "none");
  assert.equal(push(echo, energy(6000), 800, 20), "none");
  assert.equal(push(echo, energy(16000), 800 + 20 * 32, 8), "barge");
}

// 护窗内再响也不确认
{
  const guarded = new DuplexGate();
  guarded.armPlayback();
  guarded.markAudible(0);
  assert.equal(push(guarded, energy(20000), 0, 8), "none");
}

// 峰值响度不够，不确认
{
  const weak = new DuplexGate();
  weak.armPlayback();
  weak.markAudible(0);
  assert.equal(push(weak, energy(400, 0.09), 800, 10), "none");
}

// 6 帧里缺 1 帧仍确认
{
  const jitter = new DuplexGate();
  jitter.armPlayback();
  jitter.markAudible(0);
  push(jitter, energy(200), 0, 25);
  const loud = energy(12000);
  let bargeAt = -1;
  const pattern = [true, true, true, false, true, true];
  pattern.forEach((isHit, index) => {
    const sample = isHit ? loud : energy(200, 0.01);
    const decision = jitter.pushEnergy(sample, 800 + index * 32);
    if (decision === "barge" && bargeAt < 0) bargeAt = index;
  });
  assert.equal(bargeAt, 5);
}

// 播报中的转写先藏起；确认打断后放行；播完且本句提交后才冷却
{
  const stash = new DuplexGate();
  stash.armPlayback();
  stash.markAudible(0);
  assert.equal(stash.observeUtterance("欢迎光临", 100), "stash");
  push(stash, energy(300), 0, 25);
  assert.equal(push(stash, energy(14000), 800, 8), "barge");
  stash.discardStash();
  assert.equal(stash.observeUtterance("再来两瓶水", 1_200), "forward");
  stash.endPlayback(1_500);
  assert.equal(stash.observeUtterance("还在说", 1_600), "forward");
  stash.noteSubmitted(1_700);
  assert.equal(stash.observeUtterance("尾音", 1_900), "stash");
  assert.equal(stash.observeUtterance("新的一句", 1_700 + 800), "forward");
}

assert.equal(mergeUtterance("我想", "我想订一间房"), "我想订一间房");
assert.equal(mergeUtterance("我想订房", "我想订房"), "我想订房");
assert.equal(mergeUtterance("送水", "谢谢"), "送水谢谢");

console.log("duplex gate ok");
