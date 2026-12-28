// The workflow fix builder on /tools/fix-builder/ (hq#2787). It writes one GitHub Actions
// workflow from a few answers. Everything happens in the page: nothing is sent or stored.
// The action versions below are the newest major versions on each action's release page,
// read on December 28, 2026.
(function (root) {
  "use strict";

  var USES = {
    checkout: "actions/checkout@v7",
    node: "actions/setup-node@v7",
    python: "actions/setup-python@v7",
    java: "actions/setup-java@v6",
    go: "actions/setup-go@v7",
    cache: "actions/cache@v6",
    upload: "actions/upload-artifact@v7",
    pnpm: "pnpm/action-setup@v6"
  };

  var LANGUAGES = {
    node: { version: "24", managers: ["npm", "pnpm", "yarn"] },
    python: { version: "3.13", managers: ["pip", "poetry"] },
    java: { version: "25", managers: ["maven", "gradle"] },
    go: { version: "", managers: ["go"] },
    other: { version: "", managers: ["other"] }
  };

  var LOCKS = {
    npm: "package-lock.json", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock", pip: "requirements.txt",
    poetry: "poetry.lock", maven: "pom.xml", gradle: "the Gradle build files", go: "go.sum"
  };

  var CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/;

  // YAML: a single quoted string has one escape, a doubled quote.
  function quote(text) { return "'" + text.replace(/'/g, "''") + "'"; }
  // A GitHub expression string uses the same rule.
  var literal = quote;

  function indent(lines, by) {
    var pad = new Array(by + 1).join(" ");
    return lines.map(function (line) { return line ? pad + line : line; });
  }

  // ---------- checking what was typed ----------

  function branchError(name) {
    if (!name) return "Enter the branch you merge into, such as main.";
    if (/^refs\//.test(name)) return "Leave off refs/heads/ and enter only the branch name.";
    if (name.length > 200 || !/^[\p{L}\p{N}._\/#'@%=,-]+$/u.test(name)) {
      return "This builder handles letters, numbers and . _ - / # @ in a branch name. Enter one branch, with no spaces.";
    }
    if (/^[-\/]|\/$|\/\/|\.\.|\.$|(^|\/)\.|\.lock(\/|$)|^@$/.test(name)) return "Git does not allow that branch name. Check it for a stray dot, dash or slash.";
    return "";
  }

  function pathError(path) {
    if (CONTROL.test(path) || path.length > 200) return "has a character this builder cannot use, or is too long";
    if (/^\.?\//.test(path)) return "should start at the top folder of the repository, with no slash or dot in front, such as docs/**";
    if (/\/$/.test(path)) return "ends with a slash. For everything in a folder, end it with /**";
    if (/[\\?+\[\]{}!]/.test(path)) return "uses one of \\ ? + [ ] { } ! and this builder handles only * and **. A * can stand in for that character";
    if (/\*{3}/.test(path)) return "has three stars in a row. Use * or **";
    if (/\/\//.test(path)) return "has two slashes in a row";
    return "";
  }

  function pathList(text) {
    var seen = {};
    return String(text || "").split(/\r?\n/).map(function (line) { return line.trim(); }).filter(function (line) {
      if (!line || Object.prototype.hasOwnProperty.call(seen, line)) return false;
      seen[line] = true;
      return true;
    });
  }

  // dist/ and dist mean the same thing where one folder is asked for.
  function folder(text) { return String(text || "").trim().replace(/(.)\/$/, "$1"); }

  function wholeNumber(text, min, max) {
    var clean = String(text == null ? "" : text).trim();
    if (!/^\d{1,4}$/.test(clean)) return null;
    var n = Number(clean);
    return n >= min && n <= max ? n : null;
  }

  // ---------- path patterns ----------

  // GitHub's rules for the two wildcards we accept: * stops at a slash, ** does not, and
  // "**/" at the start of a folder name also matches no folder at all.
  function patternToRegex(pattern) {
    var out = "";
    for (var i = 0; i < pattern.length; i++) {
      var c = pattern.charAt(i);
      if (c === "*" && pattern.charAt(i + 1) === "*") {
        var starts = i === 0 || pattern.charAt(i - 1) === "/";
        if (starts && pattern.charAt(i + 2) === "/") { out += "(.*/)?"; i += 2; }
        else { out += ".*"; i += 1; }
      } else if (c === "*") out += "[^/]*";
      else if (/[.^$()|]/.test(c)) out += "\\" + c;
      else out += c;
    }
    return out;
  }

  function patternsToRegex(patterns) {
    return "^(" + patterns.map(patternToRegex).join("|") + ")$";
  }

  // ---------- pieces of the workflow ----------

  function filterLines(o) {
    return [
      o.pathMode === "only" ? "# Saves money: runs only when one of these files changed." : "# Saves money: no run when only these files changed.",
      o.pathMode === "only" ? "paths:" : "paths-ignore:"
    ].concat(o.paths.map(function (p) { return "  - " + quote(p); }));
  }

  function onLines(o) {
    var lines = ["on:", "  push:"];
    if (o.fixes.double) {
      lines.push("    # Saves money: a commit on a pull request runs once, not twice.", "    branches:", "      - " + quote(o.branch));
    }
    if (o.fixes.paths) lines = lines.concat(indent(filterLines(o), 4));
    if (o.fixes.paths && o.gated) {
      lines.push("  # No path filter here on purpose: a required check that never starts blocks the merge.");
      lines.push("  # The changes job below skips the work instead.");
    }
    lines.push("  pull_request:");
    if (o.fixes.paths && !o.gated) lines = lines.concat(indent(filterLines(o), 4));
    return lines;
  }

  // GitHub keeps one waiting run in a group, and a newer run takes its place. So with no deploy,
  // each run on the main branch gets a group of its own and every commit there is tested. With a
  // deploy, those runs share a group and take turns, so an older commit cannot deploy last.
  function concurrencyLines(o) {
    if (o.deploys) {
      return [
        "concurrency:",
        "  group: ${{ github.workflow }}-${{ github.ref }}",
        "  # Saves money: a new push to a pull request stops the run for the older commit.",
        "  # Other runs take turns, so a deploy is never cut off. A newer run replaces one still waiting.",
        "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}"
      ];
    }
    return [
      "concurrency:",
      "  # Each run on the branch you merge into has its own group, so every commit there is tested.",
      "  group: ${{ github.workflow }}-${{ github.ref == " + literal("refs/heads/" + o.branch) + " && github.run_id || github.ref }}",
      "  # Saves money: anywhere else, a new push stops the run for the older commit.",
      "  cancel-in-progress: true"
    ];
  }

  function changesJob(o) {
    var only = o.pathMode === "only";
    var name = only ? "RUN_FOR" : "SKIP_FOR";
    return [
      "# A small job that looks at the changed files. The test job is skipped when it says so.",
      "changes:",
      "  if: github.event_name == 'pull_request'",
      "  runs-on: ubuntu-latest",
      "  timeout-minutes: 5",
      "  outputs:",
      "    run: ${{ steps.files.outputs.run }}",
      "  steps:",
      "    - uses: " + USES.checkout,
      "      with:",
      "        # The merge commit and its parents are enough to see what the pull request changes.",
      "        fetch-depth: 2",
      "    - id: files",
      "      shell: bash",
      "      env:",
      "        # Your path list, written as one search pattern.",
      "        " + name + ": " + quote(patternsToRegex(o.paths)),
      "      run: |",
      "        git diff --name-only --no-renames -z HEAD^1 HEAD | tr '\\n\\0' '_\\n' > \"$RUNNER_TEMP/files.txt\"",
      "        found=0",
      "        LC_ALL=C grep " + (only ? "-qE" : "-qvE") + " -e \"$" + name + "\" \"$RUNNER_TEMP/files.txt\" || found=$?",
      "        # 1 means no file needs the tests. Anything else, an error included, runs them.",
      "        if [ \"$found\" -eq 1 ]; then echo \"run=false\" >> \"$GITHUB_OUTPUT\"; fi"
    ];
  }

  function gateLines() {
    return [
      "needs: changes",
      "# Saves money: skipped when the changes job says no. A skipped job counts as passed.",
      "if: ${{ !cancelled() && needs.changes.outputs.run != 'false' }}"
    ];
  }

  function timeoutLines(o) {
    return ["# Saves money: a stuck job stops here. GitHub's own limit is 360 minutes.", "timeout-minutes: " + o.timeout];
  }

  function withLines(uses, pairs) {
    var lines = ["- uses: " + uses];
    if (pairs.length) lines.push("  with:");
    pairs.forEach(function (pair) { lines.push("    " + pair); });
    return lines;
  }

  // The steps that set up the language and install packages.
  function setupSteps(o) {
    var cache = o.fixes.cache;
    var version = quote(o.version);
    var cached = function (name) {
      return cache ? ["# Saves money: reuses downloads until " + LOCKS[o.manager] + " changes.", "cache: " + name] : [];
    };
    switch (o.manager) {
      case "npm":
        return withLines(USES.node, ["node-version: " + version].concat(cached("npm"))).concat("- run: npm ci");
      case "pnpm":
        return ["# Reads the pnpm version from the packageManager line in package.json.", "- uses: " + USES.pnpm]
          .concat(withLines(USES.node, ["node-version: " + version].concat(cached("pnpm"))), "- run: pnpm install --frozen-lockfile");
      case "yarn":
        return withLines(USES.node, ["node-version: " + version].concat(cached("yarn"))).concat("- run: yarn install --frozen-lockfile");
      case "pip":
        return withLines(USES.python, ["python-version: " + version].concat(cached("pip"))).concat("- run: pip install -r requirements.txt");
      case "poetry":
        return ["- run: pipx install poetry"]
          .concat(withLines(USES.python, ["python-version: " + version].concat(cached("poetry"))), "- run: poetry install");
      case "maven":
      case "gradle":
        return withLines(USES.java, ["distribution: temurin", "java-version: " + version].concat(cached(o.manager)));
      case "go":
        return withLines(USES.go, ["go-version-file: go.mod"].concat(
          cache ? ["# Saves money: reuses modules and build output until go.sum changes.", "cache: true", "cache-dependency-path: go.sum"] : []));
      default:
        return cache ? withLines(USES.cache, [
          "path: " + quote(o.cachePath),
          "# Saves money: the saved folder is reused until the lock file changes.",
          "# No restore-keys on purpose: a near match would bring back an out of date folder.",
          "key: ${{ runner.os }}-packages-${{ hashFiles(" + literal(o.lockFile) + ") }}"
        ]) : [];
    }
  }

  var TESTS = {
    npm: "npm test", pnpm: "pnpm test", yarn: "yarn test", pip: "pytest", poetry: "poetry run pytest",
    maven: "mvn -B verify", gradle: "./gradlew build", go: "go test ./..."
  };

  // What the test step is known to write. Nothing else in the full workflow builds anything.
  var OUTPUT = { maven: /^target(\/|$)/, gradle: /^build(\/|$)/ };
  function builds(o) { return Boolean(OUTPUT[o.manager] && OUTPUT[o.manager].test(o.artifactPath)); }

  function placeholder(what) {
    return ["# This fails until you replace it, so an empty job can never look like a pass.", "- run: echo \"Put your " + what + " commands here\" && exit 1"];
  }

  function testSteps(o) {
    return TESTS[o.manager] ? ["- run: " + TESTS[o.manager]] : placeholder("install and test");
  }

  function uploadSteps(o) {
    return withLines(USES.upload, [
      "name: build",
      "path: " + quote(o.artifactPath),
      "# Saves money: stored files are deleted after this many days.",
      "retention-days: " + o.retention
    ]);
  }

  function deployQueueLines() {
    return [
      "# One deploy at a time, and a running deploy is never stopped.",
      "concurrency:",
      "  group: deploy-production",
      "  cancel-in-progress: false"
    ];
  }

  function deployIfLines(o) {
    var when = "github.event_name == 'push' && github.ref == " + literal("refs/heads/" + o.branch);
    // GitHub skips a job when any job before it in the chain was skipped, so when the changes
    // job is there, ask for the test result by name.
    return (o.gated ? ["# The changes job is skipped on a push, so this asks for the test result by name."] : [])
      .concat("if: ${{ " + (o.gated ? "!cancelled() && needs.test.result == 'success' && " : "") + when + " }}");
  }

  function deployJob(o) {
    var lines = ["deploy:", "  needs: test"].concat(indent(deployIfLines(o), 2));
    lines.push("  runs-on: ubuntu-latest");
    if (o.fixes.timeout) {
      lines.push("  # Longer than the tests on purpose: a deploy stopped halfway can leave a site broken.");
      lines.push("  timeout-minutes: " + Math.max(60, o.timeout));
    }
    return lines.concat(indent(deployQueueLines(), 2), ["  steps:", "    - uses: " + USES.checkout], indent(placeholder("deploy"), 4));
  }

  // ---------- the whole thing ----------

  function read(input) {
    var o = {
      fixes: {}, errors: {},
      language: LANGUAGES[input.language] ? input.language : "node",
      branch: String(input.branch || "").trim(),
      file: String(input.file || "").trim(),
      version: String(input.version || "").trim(),
      pathMode: input.pathMode === "only" ? "only" : "ignore",
      required: input.required === "no" ? "no" : "yes", // not sure is treated as yes
      deploys: input.deploys === "yes"
    };
    ["cancel", "double", "paths", "timeout", "cache", "retention"].forEach(function (k) {
      o.fixes[k] = Boolean(input.fixes && input.fixes[k]);
    });
    o.gated = o.fixes.paths && o.required === "yes";
    var managers = LANGUAGES[o.language].managers;
    o.manager = managers.indexOf(input.manager) >= 0 ? input.manager : managers[0];

    var wrong = branchError(o.branch);
    if (wrong) o.errors.branch = wrong;
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,80}\.ya?ml$/.test(o.file)) o.errors.file = "Use a file name that ends in .yml or .yaml, such as ci.yml, with no folder.";
    if (LANGUAGES[o.language].version && !/^\d{1,3}(\.(\d{1,3}|x)){0,2}$/.test(o.version)) {
      o.errors.version = "Enter a version such as " + LANGUAGES[o.language].version + ".";
    }
    if (o.fixes.paths) {
      o.paths = pathList(input.paths);
      if (!o.paths.length) o.errors.paths = "Enter at least one path, one on each line.";
      else if (o.paths.length > 40) o.errors.paths = "Use 40 paths or fewer.";
      o.paths.some(function (p) {
        var problem = pathError(p);
        if (!problem && /^(\*\*|\*\*\/\*|\*\*\/\*\*)$/.test(p)) problem = "matches every file, so it filters nothing useful";
        if (problem) o.errors.paths = "\"" + p + "\" " + problem + ".";
        return Boolean(problem);
      });
      var self = ".github/workflows/" + o.file;
      if (o.pathMode === "only" && !o.errors.paths && !o.errors.file && o.paths.indexOf(self) < 0) o.paths.push(self);
    }
    if (o.fixes.timeout) {
      o.slow = wholeNumber(input.slow, 1, 180);
      if (o.slow === null) o.errors.slow = "Enter whole minutes from 1 to 180.";
      else o.timeout = Math.max(10, o.slow * 2);
    }
    if (o.fixes.retention) {
      o.artifactPath = folder(input.artifactPath);
      var bad = o.artifactPath ? pathError(o.artifactPath) : "is empty. Enter the folder you upload, such as dist";
      if (bad) o.errors.artifactPath = (o.artifactPath ? "\"" + o.artifactPath + "\" " : "This ") + bad + ".";
      o.retention = wholeNumber(input.retention, 1, 90);
      if (o.retention === null) o.errors.retention = "Enter whole days from 1 to 90.";
    }
    if (o.fixes.cache && o.manager === "other") {
      o.cachePath = folder(input.cachePath);
      o.lockFile = String(input.lockFile || "").trim();
      if (!o.cachePath || pathError(o.cachePath)) o.errors.cachePath = "Enter one folder, such as ~/.cargo/registry. Do not use ? + [ ] { } or !.";
      if (!/^[A-Za-z0-9_.*][A-Za-z0-9_.*\/-]*$/.test(o.lockFile) || pathError(o.lockFile)) o.errors.lockFile = "Enter one lock file, such as **/Cargo.lock, with no spaces.";
    }
    return o;
  }

  function warnings(o) {
    var list = [];
    var add = function (title, text) { list.push({ title: title, text: text }); };
    if (o.fixes.paths && !o.gated) {
      add("If you require this check later, take the path filter out first.",
        "A workflow stopped by a path filter leaves its check pending. If the branch rules require that check, the pull request cannot be merged. Answer Yes to the required check question and this page builds the safe version.");
    }
    if (o.gated) {
      add("Require the test job, not the changes job.",
        "The test job reports a pass when it is skipped, so the pull request can be merged. The changes job costs up to a minute each time. If your tests finish in a minute or two, leave this fix out.");
      add("Check every job that waits for the test job.",
        "On a push the changes job is skipped, and GitHub then skips later jobs in the chain too, unless their own if says otherwise. A job with needs: test should start its condition with !cancelled() && needs.test.result == 'success'." + (o.deploys ? " The deploy job here does." : ""));
      add("If your required job uses a matrix, try it first.",
        "Open a pull request that changes only skipped files, and see that every required check reports before you rely on this.");
    }
    if (o.fixes.paths && o.pathMode === "only") {
      add("List every folder the tests depend on.", "A change outside your list is not tested. Think of shared code, lock files and build settings. This workflow file is on the list already.");
    }
    if (o.fixes.paths && o.deploys) {
      add("A push that only touches skipped files does not deploy.", "If those files are part of what you publish, such as a site built from docs, take them off the list.");
    }
    if (o.fixes.paths && o.paths.some(function (p) { return !/[*.]/.test(p.slice(p.lastIndexOf("/") + 1)); })) {
      add("One of your paths has no star and no file ending.", "GitHub reads it as one file with exactly that name. For a whole folder, add /** to the end.");
    }
    if (o.fixes.cancel && o.deploys) {
      add("Check every other place this file deploys from.", "Only pull request runs are canceled here. If your file also deploys previews from pull requests, give that job its own group and cancel-in-progress: false, or move it to its own workflow file.");
    }
    if (o.deploys) {
      add("Deploys take turns, and one can be passed over.", o.fixes.cancel
        ? "Runs on " + o.branch + " go one at a time, and a running deploy is never stopped. One run waits in line. If a newer one arrives, the waiting one is canceled, so that commit is not tested or deployed on its own. The newer commit normally contains it."
        : "A running deploy is never stopped. One deploy waits in line, and a newer one takes its place. Tests still run side by side, so an older commit with slow tests can deploy after a newer one. Tick \"Old runs keep going after a new push\" to make whole runs take turns.");
    } else if (o.fixes.cancel) {
      add("If this file deploys anything, change your answer above.", "This version can cancel a deploy that runs from a pull request, a tag or another branch, and it lets two merges deploy at the same time. Answer Yes to the deploy question to get the version for deploys.");
    }
    if (o.fixes.double) {
      add("A branch with no pull request is no longer tested.", "Its first run starts when you open the pull request, a draft included. Tags stop starting this workflow too. If you release from tags, add a tags line under push or keep releases in their own file.");
    } else {
      add("This workflow still runs twice on a pull request.", "It starts on push and on pull_request, with no branch limit. Tick \"The same commit is tested twice\" to fix it.");
    }
    if (o.gated || o.required === "yes") {
      add("Using a merge queue? Add one more trigger.", "Put merge_group: under on:, next to pull_request:. Without it, a required check never reports in the queue and the merge fails.");
    }
    if (o.fixes.timeout) {
      add("The limit is " + o.timeout + " minutes for the test job.", "That is twice your slowest normal run, and at least 10. A limit that is too short stops good runs, and you pay for them again. A first run with an empty cache is slower than usual.");
    }
    if (o.fixes.cache && o.manager === "other") {
      add("Check the lock file path before you trust the cache.", "If no file matches, the hash is empty, the key never changes, and the same old folder comes back every time. Cache a download folder, not build output.");
    } else if (o.fixes.cache) {
      add("Measure the cache once.", "Compare the install time before and after. On a small project, loading the cache can take as long as the install. If a cache ever looks wrong, delete it under Actions, Caches.");
    }
    if (o.fixes.cache && o.manager === "pip") {
      add("Pin versions in requirements.txt.", "With loose versions, pip can still download a newer release each time, and the cache helps less.");
    }
    if (o.manager === "pnpm") add("pnpm needs a version.", "The pnpm step fails if package.json has no packageManager line for pnpm. Add the line, or give the step a version.");
    if (o.manager === "yarn") add("This is written for Yarn 1.", "On Yarn 2 or newer, use yarn install --immutable in place of --frozen-lockfile.");
    if (o.manager === "go" && !o.fixes.cache) add("Go is cached anyway.", "setup-go turns its own cache on unless you set cache: false.");
    if (o.fixes.retention && !builds(o)) {
      add("Nothing in the full workflow builds " + o.artifactPath + ".", "It installs, tests and then uploads. If your tests do not create " + o.artifactPath + ", add your build command before the upload step. The upload action only warns when it finds no files, so the job would still pass with nothing stored.");
    }
    if (o.fixes.retention) {
      add("After " + o.retention + " days the uploaded files are gone.", "Keep anything you ship, or must keep by law or contract, somewhere else. If a matrix runs this job several times, give each upload its own name.");
    }
    return list;
  }

  function parts(o) {
    var list = [];
    var add = function (where, lines) { list.push({ where: where, code: lines.join("\n") + "\n" }); };
    if (o.fixes.double || o.fixes.paths) add("Replace the push and pull_request triggers under on:. Keep any others you have, such as schedule.", onLines(o));
    if (o.fixes.cancel) add("Add at the top level, with no spaces in front, after the on: block. If you already have a concurrency block there, replace it.", concurrencyLines(o));
    if (o.gated) {
      add("Add this job under jobs:, indented two spaces.", changesJob(o));
      add("Add inside each job that should be skipped, next to runs-on:. If the job already has needs or if, join them with these.", gateLines());
    }
    if (o.gated && o.deploys) add("Add inside your deploy job, next to needs: test. Without it, the deploy is skipped on every push. If your test job has another name, change it here.", deployIfLines(o));
    if (o.fixes.timeout) add("Add inside each test job, next to runs-on:. Give a deploy job a longer limit.", timeoutLines(o));
    if (o.fixes.cache) add("Use in place of your setup and install steps, after checkout.", setupSteps(o));
    if (o.fixes.retention) add("Use in place of your upload step. Keep your own artifact name if another job downloads it.", uploadSteps(o));
    if (o.fixes.cancel && o.deploys) add("Add inside your deploy job, next to runs-on:.", deployQueueLines());
    return list;
  }

  function workflow(o) {
    var test = ["test:"];
    if (o.gated) test = test.concat(indent(gateLines(), 2));
    test.push("  runs-on: ubuntu-latest");
    if (o.fixes.timeout) test = test.concat(indent(timeoutLines(o), 2));
    test.push("  steps:", "    - uses: " + USES.checkout);
    test = test.concat(indent(setupSteps(o), 4), indent(testSteps(o), 4));
    if (o.fixes.retention) {
      if (!builds(o)) test.push("    # Add your build command here, unless the tests already create " + o.artifactPath + ".");
      test = test.concat(indent(uploadSteps(o), 4));
    }

    var lines = ["name: CI", ""].concat(onLines(o), "");
    if (o.fixes.cancel) lines = lines.concat(concurrencyLines(o), "");
    lines.push("permissions:", "  contents: read", "", "jobs:");
    if (o.gated) lines = lines.concat(indent(changesJob(o), 2), "");
    lines = lines.concat(indent(test, 2));
    if (o.deploys) lines = lines.concat("", indent(deployJob(o), 2));
    return lines.join("\n") + "\n";
  }

  function build(input) {
    var o = read(input || {});
    var count = Object.keys(o.fixes).filter(function (k) { return o.fixes[k]; }).length;
    if (!count) o.errors.fixes = "Tick at least one problem to get a workflow.";
    if (Object.keys(o.errors).length) return { ok: false, errors: o.errors };
    return { ok: true, errors: {}, count: count, file: o.file, yaml: workflow(o), parts: parts(o), warnings: warnings(o) };
  }

  // ---------- the page ----------

  function start(doc) {
    var form = doc.querySelector("[data-builder]");
    if (!form) return;
    var one = function (selector) { return doc.querySelector(selector); };
    var all = function (selector) { return [].slice.call(form.querySelectorAll(selector)); };
    var status = one("[data-status]");
    var latest = null;
    var MANAGER_NAMES = { npm: "npm", pnpm: "pnpm", yarn: "Yarn 1", pip: "pip", poetry: "Poetry", maven: "Maven", gradle: "Gradle" };

    function value(name) {
      var el = form.elements[name];
      return el ? el.value : "";
    }

    function inputs() {
      var fixes = {};
      all("[data-fix]").forEach(function (box) { fixes[box.getAttribute("data-fix")] = box.checked; });
      var out = { fixes: fixes };
      ["language", "manager", "version", "branch", "file", "pathMode", "paths", "required", "deploys", "slow", "cachePath", "lockFile", "artifactPath", "retention"]
        .forEach(function (name) { out[name] = value(name); });
      return out;
    }

    function setLanguage() {
      var lang = LANGUAGES[value("language")];
      var select = form.elements.manager;
      select.textContent = "";
      lang.managers.forEach(function (name) {
        var option = doc.createElement("option");
        option.value = name;
        option.textContent = MANAGER_NAMES[name] || name;
        select.appendChild(option);
      });
      form.elements.version.value = lang.version;
    }

    function showFields(input) {
      var lang = LANGUAGES[input.language];
      var visible = {
        manager: lang.managers.length > 1,
        version: Boolean(lang.version),
        other: input.language === "other" && input.fixes.cache,
        paths: input.fixes.paths,
        timeout: input.fixes.timeout,
        retention: input.fixes.retention
      };
      all("[data-show]").forEach(function (el) { el.hidden = !visible[el.getAttribute("data-show")]; });
    }

    function showErrors(errors) {
      all("[data-error]").forEach(function (el) {
        var name = el.getAttribute("data-error");
        var text = errors[name] || "";
        if (el.textContent !== text) el.textContent = text;
        el.hidden = !text;
        var field = form.elements[name];
        if (!field || !field.setAttribute) return;
        if (text) field.setAttribute("aria-invalid", "true"); else field.removeAttribute("aria-invalid");
      });
    }

    function codeBlock(code, label) {
      var pre = doc.createElement("pre");
      pre.className = "yaml";
      pre.tabIndex = 0;
      pre.setAttribute("role", "region");
      pre.setAttribute("aria-label", label);
      var inner = doc.createElement("code");
      inner.textContent = code;
      pre.appendChild(inner);
      return pre;
    }

    function copy(text, block, button) {
      var label = button.getAttribute("data-label") || button.textContent;
      button.setAttribute("data-label", label);
      function done(message, note) {
        button.textContent = message;
        one("[data-copied]").textContent = note;
        root.clearTimeout(button.copyTimer);
        button.copyTimer = root.setTimeout(function () { button.textContent = label; one("[data-copied]").textContent = ""; }, 4000);
      }
      function byHand() {
        var range = doc.createRange();
        range.selectNodeContents(block);
        var selection = root.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        done("Text selected", "The browser did not allow copying. The text is selected, so copy it by hand.");
      }
      if (!root.navigator.clipboard) return byHand();
      root.navigator.clipboard.writeText(text).then(function () { done("Copied", "Copied."); }, byHand);
    }

    function show(result) {
      latest = result;
      one("[data-code]").textContent = result.yaml;
      one("[data-file]").textContent = ".github/workflows/" + result.file;
      var warn = one("[data-warnings]");
      warn.textContent = "";
      result.warnings.forEach(function (w) {
        var li = doc.createElement("li");
        var strong = doc.createElement("strong");
        strong.textContent = w.title;
        li.appendChild(strong);
        li.appendChild(doc.createTextNode(" " + w.text));
        warn.appendChild(li);
      });
      var list = one("[data-parts]");
      list.textContent = "";
      result.parts.forEach(function (part, i) {
        var li = doc.createElement("li");
        var p = doc.createElement("p");
        p.textContent = part.where;
        var block = codeBlock(part.code, "Piece " + (i + 1));
        var button = doc.createElement("button");
        button.type = "button";
        button.className = "button button-quiet";
        button.textContent = "Copy piece " + (i + 1);
        button.addEventListener("click", function () { copy(part.code, block, button); });
        li.appendChild(p);
        li.appendChild(block);
        li.appendChild(button);
        list.appendChild(li);
      });
    }

    function run() {
      var input = inputs();
      showFields(input);
      var result = build(input);
      showErrors(result.errors);
      one("[data-output]").hidden = !result.ok;
      var message;
      if (result.ok) {
        show(result);
        message = "Ready: one workflow with " + result.count + (result.count === 1 ? " fix." : " fixes.");
      } else {
        latest = null;
        var names = Object.keys(result.errors);
        message = names.length === 1 && names[0] === "fixes" ? result.errors.fixes : "Fix the marked answers above to see the workflow.";
      }
      if (status.textContent !== message) status.textContent = message;
    }

    form.addEventListener("submit", function (ev) { ev.preventDefault(); });
    form.addEventListener("input", function (ev) {
      if (ev.target.name === "language") setLanguage();
      run();
    });
    one("[data-copy]").addEventListener("click", function (ev) { if (latest) copy(latest.yaml, one("[data-code]"), ev.currentTarget); });
    one("[data-download]").addEventListener("click", function () {
      if (!latest) return;
      var url = root.URL.createObjectURL(new root.Blob([latest.yaml], { type: "text/yaml" }));
      var a = doc.createElement("a");
      a.href = url;
      a.download = latest.file;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      root.setTimeout(function () { root.URL.revokeObjectURL(url); }, 10000);
    });

    // A browser may bring back old answers on reload. Keep the ones that still fit.
    var kept = { manager: value("manager"), version: value("version") };
    setLanguage();
    if (LANGUAGES[value("language")].managers.indexOf(kept.manager) >= 0) {
      form.elements.manager.value = kept.manager;
      if (kept.version) form.elements.version.value = kept.version;
    }
    form.hidden = false;
    run();
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { build: build, patternsToRegex: patternsToRegex, LANGUAGES: LANGUAGES, USES: USES };
  }
  if (root && root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window !== "undefined" ? window : null);
