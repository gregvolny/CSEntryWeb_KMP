package gov.census.cspro.maps

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MapDataTest {

    @Test
    fun markerIdsStartAtOneAndAreNotReusedAfterRemoval() {
        val map = MapData()

        val first = map.addMarker(38.5, -77.25)
        val second = map.addMarker(1.0, 2.0)
        map.removeMarker(second)
        val third = map.addMarker(3.0, 4.0)

        assertEquals(1, first)
        assertEquals(2, second)
        assertEquals(3, third)
        assertEquals(listOf(1, 3), map.getMarkers().map { it.id })
    }

    @Test
    fun aMarkerShowsEitherTextOrAnImage() {
        val map = MapData()
        val id = map.addMarker(0.0, 0.0)

        map.setMarkerImage(id, "pin.png")
        map.setMarkerText(id, "A", backgroundColor = 0x112233, textColor = 0xFFFFFF)
        assertEquals("A", map.getMarker(id)?.text)
        assertNull(map.getMarker(id)?.imagePath)
        assertEquals(0x112233, map.getMarker(id)?.backgroundColor)
        assertEquals(0xFFFFFF, map.getMarker(id)?.textColor)

        map.setMarkerImage(id, "pin.png")
        assertEquals("pin.png", map.getMarker(id)?.imagePath)
        assertNull(map.getMarker(id)?.text)
    }

    @Test
    fun markerLocationCanBeMovedAndReadBack() {
        val map = MapData()
        val id = map.addMarker(1.0, 2.0)

        map.setMarkerLocation(id, 3.5, 4.5)

        assertEquals(3.5 to 4.5, map.getMarkerLocation(id))
    }

    @Test
    fun operationsOnUnknownMarkersAreIgnored() {
        val map = MapData()

        map.setMarkerText(42, "x", 0, 0)
        map.setMarkerOnClick(42, 7)
        map.removeMarker(42)

        assertNull(map.getMarker(42))
        assertNull(map.getMarkerLocation(42))
        assertTrue(map.getMarkers().isEmpty())
    }

    @Test
    fun markerCallbacksAreUnsetUntilRegistered() {
        val map = MapData()
        val id = map.addMarker(0.0, 0.0)
        assertEquals(-1, map.getMarker(id)?.onClickCallback)
        assertEquals(-1, map.getMarker(id)?.onDragCallback)

        map.setMarkerOnClick(id, 5)
        map.setMarkerOnClickInfoWindow(id, 6)
        map.setMarkerOnDrag(id, 7)

        assertEquals(5, map.getMarker(id)?.onClickCallback)
        assertEquals(6, map.getMarker(id)?.onClickInfoWindowCallback)
        assertEquals(7, map.getMarker(id)?.onDragCallback)
    }

    @Test
    fun buttonsAndGeometryGetTheirOwnIdSequences() {
        val map = MapData()
        map.addMarker(0.0, 0.0)

        val button = map.addButton(imagePath = null, label = "Done", callbackId = 9)
        val geometry = map.addGeometry(FeatureCollection())

        assertEquals(1, button)
        assertEquals(1, geometry)
        assertEquals(listOf(MapButton(1, null, "Done", 9)), map.getButtons())
        assertEquals(listOf(1), map.getGeometry().map { it.first })
    }

    @Test
    fun zoomToBoundsRemembersTheBoxAndItsPadding() {
        val map = MapData()

        map.zoomToBounds(minLat = -1.0, minLon = -2.0, maxLat = 3.0, maxLon = 4.0, paddingPct = 0.1)

        assertEquals(BoundingBox(-1.0, -2.0, 3.0, 4.0), map.zoomToBounds)
        assertEquals(0.1, map.zoomToBoundsPaddingPct)
    }

    @Test
    fun clearRemovesEverythingAndRestartsTheIdSequences() {
        val map = MapData()
        map.addMarker(1.0, 2.0)
        map.addButton(null, "Done", 9)
        map.addGeometry(FeatureCollection())
        map.title = "Listing"
        map.showCurrentLocation = true
        map.zoomToPoint(1.0, 2.0, 12f)
        map.setBaseMap(BaseMapSelection(BaseMapType.SATELLITE))

        map.clear()

        assertTrue(map.getMarkers().isEmpty())
        assertTrue(map.getButtons().isEmpty())
        assertTrue(map.getGeometry().isEmpty())
        assertNull(map.title)
        assertEquals(false, map.showCurrentLocation)
        assertNull(map.zoomToPoint)
        assertEquals(BaseMapSelection(BaseMapType.NORMAL), map.baseMapSelection)
        assertEquals(1, map.addMarker(5.0, 6.0))
        assertEquals(1, map.addButton(null, "Again", 1))
    }
}
