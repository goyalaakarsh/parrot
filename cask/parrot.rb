cask "parrot" do
  version "0.5.0"
  sha256 "PLACEHOLDER_TO_BE_UPDATED_AFTER_FIRST_BUILD"

  url "https://github.com/goyalaakarsh/parrot/releases/download/v#{version}/Parrot_#{version}_aarch64.dmg"
  name "Parrot"
  desc "Clipboard manager you love"
  homepage "https://github.com/goyalaakarsh/parrot"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Parrot.app"

  zap trash: [
    "~/Library/Application Support/com.parrot.desktop",
    "~/Library/Preferences/com.parrot.desktop.plist",
    "~/Library/Caches/com.parrot.desktop",
  ]
end
