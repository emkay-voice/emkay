"""Where Emkay hears, speaks and thinks – and what it sent out – as a control
panel page (controlpanel.json): the privacy chip's page, on any screen that
draws the panel's pages (ovos-gui-web on Emkay's own) and in the panel.

Where each part is, the page knows (web/privacy.js): it tells the worker
(emkay_mobile/privacy_page.py) after every change, and the panel is answered
from that. "Local only" is the same bus message as "go offline" by voice
(ovos.local_only); Emkay Light starts Emkay again. What was sent out is the
network log on the device (web/netlog.js, ~/.local/state/emkay/network.jsonl):
only the address, the size and who asked, never what was asked.

Bus (``ovos.emkay.privacy.``): ``get`` -> {hear, voice, think, room,
local_only, light, can_light}; ``local`` {enabled}; ``light`` {enabled};
``net`` -> {services, calls, size, blocked, items}; ``net.file`` -> {file}
(the log as JSON, base64); ``net.clear``.
"""

PREFIX = "ovos.emkay.privacy."
