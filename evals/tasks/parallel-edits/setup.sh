# a git repo, so subagents get their own worktrees and can run in parallel
git init -q
git add -A
git -c user.name=eval -c user.email=eval@local commit -qm start
