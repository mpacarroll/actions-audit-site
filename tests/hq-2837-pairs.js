// The ten pairs on /quiz/ (hq#2837) and the sums behind them. The page holds the same
// words as plain HTML, and hq-2837-quiz.test.js fails if the two ever disagree.
// All money is in mills, tenths of a cent, so nothing is lost to floating point.
"use strict";

// GitHub's Actions runner pricing page, read on December 28, 2026.
const MILLS = { "ubuntu-latest": 6, "windows-latest": 10, "macos-latest": 62, "ubuntu-24.04-8core": 22 };
const STORAGE_MILLS = 250; // artifacts, one GB for one month
const DAYS = 30;
const CHECKOUT = "      - uses: actions/checkout@v7\n";

const billed = (seconds) => Math.ceil(seconds / 60); // each job, up to a whole minute
const money = (mills) => {
  if (mills % 10) throw new Error("not a whole cent: " + mills);
  return "$" + (mills / 1000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const rate = (mills) => "$" + (mills / 1000).toFixed(3);
const time = (s) => [
  s >= 60 ? Math.floor(s / 60) + " min" : "",
  s % 60 ? (s % 60) + " sec" : "",
].filter(Boolean).join(" ");

// jobs: groups of equal jobs in one run, [how many, seconds each, runner label].
// count: runs a month, or groups of runs where one entry lists several runs.
function cost(side) {
  if (side.free) return 0;
  const perRun = side.jobs.reduce((sum, [n, sec, label]) => sum + n * billed(sec) * MILLS[label], 0);
  return perRun * side.count + (side.storedGB || 0) * STORAGE_MILLS;
}

function sum(side) {
  if (side.free) return "Public repository, standard runners: no charge";
  const one = side.jobs.map(([n, sec, label]) =>
    (n > 1 ? n + " " + (side.jobWord || "jobs") + " x " : "") + billed(sec) + " min x " + rate(MILLS[label]));
  const minutes = side.count.toLocaleString("en-US") + " " + (side.countWord || "runs") + " x " + (one.length > 1 ? "(" + one.join(" + ") + ")" : one[0]);
  if (!side.storedGB) return minutes;
  return minutes + " + " + side.storedGB + " GB kept x " + money(STORAGE_MILLS);
}

function winner(pair) {
  const a = cost(pair.a), b = cost(pair.b);
  return a === b ? "tie" : a > b ? "a" : "b";
}

const L = "ubuntu-latest", W = "windows-latest", M = "macos-latest", BIG = "ubuntu-24.04-8core";
const job = (name, label, rest) => `jobs:\n  ${name}:\n    runs-on: ${label}\n${rest}`;
const steps = (...lines) => "    steps:\n" + CHECKOUT + lines.map((l) => "      - run: " + l + "\n").join("");

const PAIRS = [
  {
    id: "small", name: "One big job, six tiny ones",
    a: {
      file: "check.yml", jobs: [[1, 280, L]], count: 500,
      yaml: "on: pull_request\n" + job("check", L, steps("npm ci", "npm run check:all")),
      facts: ["One job, " + time(280), "500 runs a month"],
    },
    b: {
      file: "checks.yml", jobs: [[6, 12, L]], count: 500,
      yaml: "on: pull_request\n" + job("check", L,
        "    strategy:\n      matrix:\n        task: [lint, types, links,\n          spelling, format, dates]\n" + steps("./check ${{ matrix.task }}")),
      facts: ["Six jobs, " + time(12) + " each", "500 runs a month"],
    },
    why: "GitHub rounds every job up to a whole minute, so each 12 second job is billed as a full one. B does 72 seconds of work and pays for six minutes.",
    guide: ["guides/rounded-minutes/", "Why short GitHub Actions jobs cost a full minute each"],
  },
  {
    id: "mac", name: "The quick lint and the slow tests",
    a: {
      file: "lint.yml", jobs: [[1, 50, M]], count: 400,
      yaml: "on: pull_request\n" + job("lint", M, steps("npx eslint .")),
      facts: ["One job, " + time(50), "400 runs a month"],
    },
    b: {
      file: "test.yml", jobs: [[1, 590, L]], count: 400,
      yaml: "on: pull_request\n" + job("test", L, steps("npm ci", "npm test")),
      facts: ["One job, " + time(590), "400 runs a month"],
    },
    why: "One minute on a standard Mac runner costs more than ten on a standard Linux one. Lint gives the same answer on either.",
    guide: ["guides/macos-minutes/", "Why GitHub Actions bills macOS at ten times Linux"],
  },
  {
    id: "double", name: "Six minutes or ten",
    a: {
      file: "ci.yml", jobs: [[1, 345, L]], count: 600,
      yaml: "on: [push, pull_request]\n" + job("test", L, steps("npm ci", "npm test")),
      facts: ["One job, " + time(345), "300 commits a month, each pushed to a branch with an open pull request"],
    },
    b: {
      file: "ci.yml", jobs: [[1, 580, L]], count: 300,
      yaml: "on: pull_request\n" + job("test", L, steps("npm ci", "npm test")),
      facts: ["One job, " + time(580), "300 commits a month, each pushed to a branch with an open pull request"],
    },
    why: "A listens for two events, and one push to an open pull request sets off both. Its 300 commits become 600 runs of the same tests.",
    guide: ["guides/double-runs/", "Stop GitHub Actions from running every commit twice"],
  },
  {
    id: "cron", name: "The long suite and the little ping",
    a: {
      file: "full-suite.yml", jobs: [[1, 2380, L]], count: 200,
      yaml: "on: pull_request\n" + job("test", L, steps("npm ci", "npm run test:everything")),
      facts: ["One job, " + time(2380), "200 runs a month"],
    },
    b: {
      file: "ping.yml", jobs: [[1, 15, L]], count: 8640,
      yaml: "on:\n  schedule:\n    - cron: '*/5 * * * *'\n" + job("ping", L, "    steps:\n      - run: curl -f https://example.com\n"),
      facts: ["One job, " + time(15), "Every run starts, day and night, for 30 days"],
    },
    why: "Every five minutes is 288 runs a day, and each 15 second ping is billed as a minute. Nobody has to push anything for that to add up.",
    guide: ["guides/path-filters/", "Skip GitHub Actions runs that do not need to happen"],
  },
  {
    id: "matrix", name: "The grid and the slab",
    a: {
      file: "grid.yml", jobs: [[3, 130, L], [3, 130, W]], count: 250,
      yaml: "on: pull_request\n" + job("test", "${{ matrix.os }}",
        "    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n        shard: [1, 2, 3]\n" + steps("./test ${{ matrix.shard }}")),
      facts: ["Each job takes " + time(130), "250 runs a month"],
    },
    b: {
      file: "slab.yml", jobs: [[1, 1490, L]], count: 250,
      yaml: "on: pull_request\n" + job("test", L, steps("./test all")),
      facts: ["One job, " + time(1490), "250 runs a month"],
    },
    why: "Two systems times three shards is six jobs, but they are short and only half are on Windows. A matrix multiplies the bill, so do the multiplication before you blame it.",
    guide: ["guides/rounded-minutes/", "Why short GitHub Actions jobs cost a full minute each"],
  },
  {
    id: "larger", name: "The big machine",
    a: {
      file: "build.yml", jobs: [[1, 1180, L]], count: 300,
      yaml: "on: pull_request\n" + job("build", L, steps("make -j2")),
      facts: ["The standard 2-core runner, at $0.006 a minute", "One job, " + time(1180), "300 runs a month"],
    },
    b: {
      file: "build.yml", jobs: [[1, 285, BIG]], count: 300,
      yaml: "on: pull_request\n" + job("build", BIG, steps("make -j8")),
      facts: ["An 8-core larger runner, at $0.022 a minute", "One job, " + time(285), "300 runs a month"],
    },
    why: "The 8-core minute costs almost four times as much, and this build needs only a quarter of the minutes. That works for a build that can use every core, and not for one that spends its time waiting.",
    guide: ["answers/#larger-runner", "Is a larger runner cheaper because it finishes sooner?"],
  },
  {
    id: "split", name: "Twenty minutes, sliced",
    a: {
      file: "test.yml", jobs: [[4, 290, L]], count: 300,
      yaml: "on: pull_request\n" + job("test", L,
        "    strategy:\n      matrix:\n        shard: [1, 2, 3, 4]\n" + steps("./test ${{ matrix.shard }}")),
      facts: ["Each job takes " + time(290), "300 runs a month"],
    },
    b: {
      file: "test.yml", jobs: [[1, 1160, L]], count: 300,
      yaml: "on: pull_request\n" + job("test", L, steps("./test all")),
      facts: ["One job, " + time(1160), "300 runs a month"],
    },
    why: "Four jobs of five billed minutes and one job of twenty come to the same money. A gives you the answer in about a quarter of the time, for nothing extra.",
    guide: ["guides/rounded-minutes/", "Why short GitHub Actions jobs cost a full minute each"],
  },
  {
    id: "cancel", name: "Push, typo, push, typo, push",
    a: {
      file: "ci.yml", jobs: [[2, 100, L], [1, 890, L]], jobWord: "canceled runs", count: 100, countWord: "bursts",
      yaml: "on: pull_request\nconcurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\n" + job("test", L, steps("npm ci", "npm test")),
      facts: ["One job, " + time(890) + " if it finishes", "100 bursts a month: three pushes to one pull request, " + time(100) + " apart"],
    },
    b: {
      file: "ci.yml", jobs: [[3, 590, L]], jobWord: "runs", count: 100, countWord: "bursts",
      yaml: "on: pull_request\n" + job("test", L, steps("npm ci", "npm test")),
      facts: ["One job, " + time(590), "100 bursts a month: three pushes to one pull request, " + time(100) + " apart"],
    },
    why: "B runs all three pushes to the end, though only the last one matters. A stops each old run when the next push lands, and pays only for the minutes it had used.",
    guide: ["guides/concurrency/", "Cancel old GitHub Actions runs with concurrency"],
  },
  {
    id: "storage", name: "The souvenir",
    a: {
      file: "report.yml", jobs: [[1, 100, L]], count: 200, storedGB: 150,
      yaml: "on: pull_request\n" + job("report", L, steps("./make-report") +
        "      - uses: actions/upload-artifact@v7\n        with:\n          name: report\n          path: report/\n"),
      facts: ["One job, " + time(100), "200 runs a month, each saving 256 MB", "Files are kept for GitHub's default 90 days, and it has run like this for longer than that"],
    },
    b: {
      file: "test.yml", jobs: [[1, 1170, L]], count: 200,
      yaml: "on: pull_request\n" + job("test", L, steps("npm ci", "npm test")),
      facts: ["One job, " + time(1170), "200 runs a month, saving nothing"],
    },
    why: "Ninety days of reports is 600 files, or 150 GB, and GitHub charges for storage by the hour. Adding retention-days: 5 to the upload step would keep about 8 GB in place of 150.",
    guide: ["answers/#storage-cost", "Does GitHub charge for artifacts and caches?"],
  },
  {
    id: "public", name: "The giant and the crumb",
    a: {
      file: "everything.yml", free: true, jobs: [[1, 1790, L], [1, 1790, W], [1, 1790, M]], count: 1000,
      yaml: "on: pull_request\n" + job("test", "${{ matrix.os }}",
        "    strategy:\n      matrix:\n        os: [ubuntu-latest,\n          windows-latest, macos-latest]\n" + steps("npm ci", "npm test")),
      facts: ["In a public repository", "Each job takes " + time(1790), "1,000 runs a month"],
    },
    b: {
      file: "spelling.yml", jobs: [[1, 20, L]], count: 100,
      yaml: "on: pull_request\n" + job("spelling", L, steps("./check-spelling")),
      facts: ["In a private repository", "One job, " + time(20), "100 runs a month"],
    },
    why: "Standard runners are free in public repositories, even the Macs. Larger runners are not, so A would get a bill if it moved to one.",
    guide: ["answers/#public-repositories", "Is GitHub Actions free for public repositories?"],
  },
];

module.exports = { MILLS, STORAGE_MILLS, DAYS, PAIRS, billed, money, rate, time, cost, sum, winner };
