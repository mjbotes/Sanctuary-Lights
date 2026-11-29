'use strict';
// A small GDTF fixture type (description.xml) for tests
const GDTF_XML = `<?xml version="1.0"?>
<GDTF DataVersion="1.1">
  <FixtureType Name="Spot 300" LongName="Spot 300" Manufacturer="Example Lighting">
    <Wheels>
      <Wheel Name="Color1">
        <Slot Name="Open" Color="0.3127,0.3290,100"/>
        <Slot Name="Red" Color="0.6400,0.3300,20"/>
        <Slot Name="Blue" Color="0.1500,0.0600,10"/>
      </Wheel>
    </Wheels>
    <DMXModes>
      <DMXMode Name="Standard">
        <DMXChannels>
          <DMXChannel DMXBreak="1" Offset="1,2"><LogicalChannel Attribute="Pan"><ChannelFunction Attribute="Pan" DMXFrom="0/2" Default="32768/2"/></LogicalChannel></DMXChannel>
          <DMXChannel DMXBreak="1" Offset="3,4"><LogicalChannel Attribute="Tilt"><ChannelFunction Attribute="Tilt" DMXFrom="0/2" Default="32768/2"/></LogicalChannel></DMXChannel>
          <DMXChannel DMXBreak="1" Offset="5"><LogicalChannel Attribute="Shutter1">
            <ChannelFunction Name="Closed" Attribute="Shutter1" DMXFrom="0/1"/>
            <ChannelFunction Name="Open" Attribute="Shutter1" DMXFrom="32/1"/>
            <ChannelFunction Name="Strobe" Attribute="Shutter1Strobe" DMXFrom="64/1"/>
          </LogicalChannel></DMXChannel>
          <DMXChannel DMXBreak="1" Offset="6"><LogicalChannel Attribute="Dimmer"><ChannelFunction Attribute="Dimmer" DMXFrom="0/1" Default="0/1"/></LogicalChannel></DMXChannel>
          <DMXChannel DMXBreak="1" Offset="7"><LogicalChannel Attribute="Color1"><ChannelFunction Attribute="Color1" Wheel="Color1" DMXFrom="0/1">
            <ChannelSet Name="Open" DMXFrom="0/1" WheelSlotIndex="1"/>
            <ChannelSet Name="Red" DMXFrom="10/1" WheelSlotIndex="2"/>
            <ChannelSet Name="Blue" DMXFrom="20/1" WheelSlotIndex="3"/>
          </ChannelFunction></LogicalChannel></DMXChannel>
          <DMXChannel DMXBreak="1" Offset="8"><LogicalChannel Attribute="Gobo1"><ChannelFunction Attribute="Gobo1" DMXFrom="0/1"/></LogicalChannel></DMXChannel>
          <DMXChannel DMXBreak="1" Offset=""><LogicalChannel Attribute="Virtual"/></DMXChannel>
        </DMXChannels>
      </DMXMode>
      <DMXMode Name="Basic">
        <DMXChannels>
          <DMXChannel DMXBreak="1" Offset="1"><LogicalChannel Attribute="Dimmer"/></DMXChannel>
        </DMXChannels>
      </DMXMode>
    </DMXModes>
  </FixtureType>
</GDTF>`;

module.exports = { GDTF_XML };
