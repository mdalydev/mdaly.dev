---
title: "Implementing VLANs: The War on Flat Networks"
date: 2026/12/29
description: One flat /24 moved to four VLANs, a firewall that enforces them, and a tailnet that carries real source addresses. This post covers the design, port map, rule tables, and the issues along the way.
---
The homelab has been where most of my time has gone lately. The recent projects have mostly been AI related: Open WebUI, an OpenCode box on its own VM, and a self-hosted finance app in the works. VLANs had been sitting on my to-do list for a while, mostly because I knew how much of the lab would have to be adjusted to get there.

The reason to finally do it was the IoT problem. Every smart device on my network was on the same subnet as my servers and management interfaces, so an Apple home device connected over Wi-Fi had the same layer 2 reach as the Proxmox host.

My lab had run on a single subnet since the first time I set up OPNsense, 10.10.1.0/24. It stayed that way while services were added and other networks were built around it. Given my goals in security, that wasn't going to be permanent.

![Flat LAN diagram ](/blog/images/lan-before.png)

So, the plan: three VLANs, mgmt, services and untrusted. That was adjusted during the migration by adding a fourth, admin. The argument for the addition is just that the devices used for management should not share a subnet with the management plane, mainly because those devices require different access. It is the same setup I saw at two different organisations during my internships, which made sense when I was the one making the VLANs.

## The Zone Map

A zone should start with a few lines deciding what each is for. Mgmt is machines only and nothing else can reach it. Services can be reached, but initiates very little. Untrusted gets the internet, DHCP, DNS and nothing internal. Admin reaches everything, with nothing initiating into it.

As far as migrating addresses I wasn't too clever. The first two octets and the last one stayed the same, with the third taking the value of whichever VLAN it was on. Home Assistant is .101 and ai-app is .120 wherever they live, so when I read 10.10.20.105 in a rule I know the zone and the host without opening a table. Renumbering everything sounds like a lot of extra effort, but I was already editing everything.

I want to note two smaller decisions that were made. VLAN 1 still exists, empty, because this switch will not delete it. And the Proxmox guests that had firewalls kept them. Just because the firewall does segmentation, it doesn't make a host firewall worthless. The goal is to have as many layers of security as makes sense, balancing layers with usability and access.

![VLAN plan diagram ](/blog/images/vlan-plan.png)

## The Switch

The switch was the first stop, with nine ports, five of which are in use.

![Write up per-port on managed switch](/blog/images/switch-diagram.png)

Port 1 carries the UniFi U6+ with PoE enabled. The AP's management is the untagged traffic, and the wireless clients arrive tagged based on how they authenticated. This is also where PPSK came in. The AP broadcasts one SSID, with different passphrases for different VLANs. In the end there were two keys, IoT to VLAN 30 and admin to VLAN 40. I did not want a pile of SSIDs, and a RADIUS server would have been an interesting detour, but given time constraints, PPSK gave me what I needed.

Port 2 is the Proxmox host: untagged on 10 for the host itself, tagged on 20 and 30 for its guests. The 30 tag is spare. Nothing lives on untrusted today, since the Apple kit joins over Wi-Fi, so the tag is there for a guest that needs it.

PVID matters as much as membership. Every access port carries its own VLAN as its PVID, and the trunk keeps PVID 1. I got this wrong twice, both times on an access port. A port that was an untagged member of a VLAN with PVID 1 dropped everything: link up, 169.254 address, nothing in any capture. Removing a port from VLAN 1 and adding it to another VLAN are also two separate edits, not one. The same class of mistake bit the trunk. Changing its PVID knocked VLAN 10 out of the tagged list, and VLAN 10 went dark while the firewall itself still answered.

## OPNsense

Layer 3 is where the zones become more official. Four VLAN devices on ix0, one per zone, each assigned as its own interface with its own address. DHCP in dnsmasq, with a range per zone and a host entry per MAC so known devices keep predictable addresses.

The most time consuming lesson of this project came from this step. A VLAN interface created in OPNsense after boot will not carry traffic until OPNsense is restarted. Two of the four zones had zero packets for an hour with a correct configuration. Reboot the firewall.

## The Rules

The rules took the most thinking of anything in the build, and the order is what made them manageable. The rule sets are where the design is actually written down. Admin reaches everything. Services can be reached, but initiates very little, and what it does initiate is one host and one port. Untrusted gets the internet and DNS and nothing internal, with one exception, because the HomeKit hub needs one port to Home Assistant. The firewall's own interface sits in mgmt and no other zone can reach it.

```
Services - Reached by a lot but reaching very little

  1  Pass   UDP  any:68 -> 10.10.20.1:67             DHCP
  2  Pass   any  10.10.20.101 -> untrusted net       HA to its devices
  3  Pass   TCP  10.10.20.105 -> 10.10.10.100:22     collector to Proxmox
  4  Pass   TCP  10.10.20.105 -> hub:22              collector to hub
  5  Pass   TCP  10.10.20.105 -> desktop:11434       digest to Ollama
  6  Block  any  services -> mgmt, untrusted, tailnet, admin, WAN
  7  Pass   any  services -> any                     internet and DNS

Untrusted - DNS + DHCP + Internet, nothing else

  1  Pass   UDP  any:68 -> 10.10.30.1:67             DHCP
  2  Pass   TCP  untrusted -> 10.10.20.101:21064     HomeKit hub to HA
  3  Block  any  untrusted -> tailnet, admin, mgmt, services, WAN
  4  Pass   any  untrusted -> any                    internet and DNS

Admin - Pass all

  1  Pass   UDP  any:68 -> 10.10.40.1:67             DHCP
  2  Pass   any  admin -> any                        everything out

Mgmt - DNS + DHCP + Services + Internet (blocks admin and untrusted)

  1  Pass   UDP  any:68 -> 10.10.10.1:67             DHCP
  2  Pass   TCP / UDP mgmt -> 10.10.10.1:53          DNS
  3  Block  any  mgmt -> admin, untrusted            block to local except services
  4  Pass   any  mgmt -> any                         mgmt hosts internet + rest
```

Order is most of the work. The narrow pass has to sit above the block it excepts, and every block list names every internal zone, so the closing "pass to any" is only ever internet and DNS. That is what keeps the rule set honest. A rule that reads correctly but sits below its own block is a rule that does nothing.

The part I am pretty happy with is rule 3 on Services. The collector reaches the management zone on one host and one port, and that is the only management destination in the entire services tab. The wide open version would have been one line and much easier.

At this point the zones existed, the ports were mapped and the rules were written, and nothing had moved yet. Tailnet and everything that broke is up next.

## Moving the Guests

The move went least critical and smallest first, which meant starting inside Proxmox: five guests, two containers and three VMs, all of which were moving to VLAN 20. The switch was already done, since the Proxmox switch port was configured to pass services.

The steps were the same each time. Confirm DHCP, move the DHCP host record to an address that now carries the VLAN in it, set the tag on the network interface, restart, and check traffic in the Proxmox interface. For most guests there was nothing to change inside the operating system. For the local MCP server the new address was 10.10.20.103. Four more of those, and then the host.

## The Hypervisor

The host was the part that ended up costing me most of my evening since everything is riding on it.

Two approaches failed first. A DHCP reservation, which the Proxmox interface will not set on a bridge, and hand edits get overwritten the next time the interface reloads from the web form. Then a VLAN sub-interface, vmbr0.10, which is correct but adds moving parts, and had the side benefit of teaching me that a port can only be tagged or untagged in a VLAN, never both.

What I ended up going with:

```
auto vmbr0
iface vmbr0 inet static
        address 10.10.10.100/24
        gateway 10.10.10.1
        bridge-ports nic0
        bridge-stp off
        bridge-fd 0
        bridge-vlan-aware yes
        bridge-vids 2-4094
```

Port 2 untagged on 10 for the host, tagged on 20 and 30 for the guests.

The host then went unreachable, and that marked three faults in one afternoon:

1.  The gateway was still on vmbr0 while the address had moved to vmbr0.10

2.  Setting port 9's PVID to 10 dropped VLAN 10 out of its tagged list

3.  The AP controller was tagged 10 on a port that was untagged 10

Nothing makes you value Proxmox console access like losing the only way into the host you are working on. That hour was spent leaning over my desk to reach the monitor's HDMI port. Two things I would do differently: set the Listen interfaces to the management VLAN and Tailscale before removing the old LAN interface, and when an interface vanishes from the wiring, plugging the laptop into the management port is a more comfortable fix.

## The Admin Workaround

The Apple devices were set up correctly on an untrusted PPSK. About two hours later they had moved themselves to admin, which was unacceptable (and disappointing). My phone had joined the admin network, and Wi-Fi password sharing handed the passphrase to the TV and speakers.

The fix was to put the phone back on the untrusted key and reach my services over the tailnet instead. The ACL policies on the hub (Oracle VM that runs Headscale) let the phone reach specific destinations over the subnet routes, so at home it still reaches the firewall, the switch and local devices, plus the services that only exist on the tailnet. The phone reaches nothing internally by any bypass rule and instead leaves and comes back through a different door.

## SNAT, and the Rules That Were Pointless

With SNAT on, tailnet devices reach internal devices by presenting as the firewall instead of their own address. That sounds harmless until you notice the traffic then matches the rule that lets the firewall send anything. Every rule on the tailnet tab of the firewall was restricting the wrong IPs. This meant that the ACL list in Headscale was the only restriction left, and the Proxmox guest firewalls were being reached by a source they never allowed.

Disabling SNAT fixed it, with one source NAT rule in the other direction so traffic from the lab still leaves from an address the ACL recognises. Two lessons came with it. Approving routes replaces the whole list, so the full set goes in every time, and the policy is checked before the service is restarted.

## The VLAN Nobody Configured

After finishing the project, I was spinning up a financial service for the lab, and the new Debian guest could not reach the internet. It was configured the way I typically do, plus the new VLAN 20 tag. Everything appeared right.

The Proxmox host had a VLAN 20 sub-interface on its physical NIC (nic0.20), with a second bridge, vmbr0v20, behind it. Nothing in /etc/network/interfaces, interfaces.d or SDN had defined either one. They existed only in the running kernel, made by hand on the day of the build, and of course I forgot to clean it up.

Because nic0.20 exists, the kernel hands incoming VLAN 20 frames to it and into vmbr0v20 instead of through vmbr0's VLAN filter. The guest could send and never receive. A capture showed the ARP request leaving tagged 20 and OPNsense answering, correctly tagged 20, five times in a row, while the guest's neighbour entry sat at FAILED and no DHCP lease arrived.

What made it confusing is that VLAN 20 appeared on the broken guest's port and nowhere else, while the guests that worked looked unconfigured. Those other guests were a ticking time bomb. They worked because they were attached to vmbr0v20 at runtime during the migration, with their config files never rewritten, so the new guest was the first one to boot broken. bridge link show gave it away: the working guests said master vmbr0v20.

A host reboot removed the undefined interfaces and every guest came up on the documented layout. The lesson worth keeping is that when a tag is set, check that nothing else on the host owns that VLAN.

```
bridge link show | grep fwpr<vmid>p0
```

Above will tell you which bridge the guest is actually on.

## Final Thoughts

Implementing these VLANs changed how I see the lab. These changes do improve security, but they add cost too. If a system has significant technical debt, or a network that grew without a plan, each security change gets harder than the last. The clearest lesson is to set it up correctly the first time, because a shortcut taken now is time lost later.

They are worth the effort, and they mean I will run into problems that were not there before. But when other people use the services you host, it matters that a compromised machine has as small a blast radius as possible.

Finally, I don't consider it finished. Over time I will check that what I expect to be true matches what is actually true, because peer review beats the expectation of getting it right the first time.