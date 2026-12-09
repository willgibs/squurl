# dmgbuild's settings for Squurl's disk image (round 18, R18-2 option B). release.sh passes
# -D app=<Squurl.app> -D background=<background.png>; dmgbuild finds background@2x.png beside it.
# The window: 660 by 344 points of picture under its title bar, no toolbar, sidebar, path or
# status bar; the app at the left and the Applications folder at the right, 128-point icons whose
# centers are at (164, 140) and (496, 140) of the picture.
import os.path

app = defines["app"]  # noqa: F821 (dmgbuild provides `defines`)
background = defines["background"]  # noqa: F821

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
hide_extension = [os.path.basename(app)]

window_rect = ((100, 100), (660, 344))
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
show_icon_preview = False
include_icon_view_settings = True
include_list_view_settings = False

icon_size = 128
arrange_by = None
icon_locations = {os.path.basename(app): (164, 140), "Applications": (496, 140)}
