using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;
using SimpleJSON;

/// <summary>Loads one ArcGIS layer around the viewer and places a marker per feature.</summary>
public class LoadData : MonoBehaviour
{
    // Set of markers to randomly use (variations like trees or buildings)
    public List<GameObject> allMarkers;

    [Tooltip("Search radius for features, in meters")]
    public float markerDistance = 100;
    [Tooltip("Uniform scale applied to each marker")]
    public float markerScale = 1;
    [Tooltip("Height of markers above the session floor, in meters")]
    public float markerAltitude = 0;

    [Tooltip("URL to the ArcGIS Feature Layer")]
    public string markerLayerUrl = "https://services.arcgis.com/bkrWlSKcjUDFDtgw/ArcGIS/rest/services/DC_Trees_Republished/FeatureServer/0";
    [Tooltip("Attribute of unique identifier.")]
    public string markerLayerId = "OBJECTID";
    [Tooltip("Attribute to show on text overlay.")]
    public string markerLayerDisplay = "OBJECTID";
    [Tooltip("Geometry type of the feature layer (point, polygon)")]
    public string markerLayerType = "point";

    public GameObject signPost = null;

    public LocationController locationController;
    public Button loadDataButton;

    // Created markers and where they are on Earth, keyed by feature id.
    private readonly Dictionary<string, GameObject> m_markers = new Dictionary<string, GameObject>();
    private readonly Dictionary<string, Vector2d> m_markerCoordinates = new Dictionary<string, Vector2d>();

    private bool m_locationUpdatedSubscribed = false;

    private struct Vector2d
    {
        public double lat, lon;
    }

    void Awake()
    {
        if (loadDataButton != null) loadDataButton.onClick.AddListener(UpdateData);
    }

    public void UpdateData()
    {
        // Only subscribe to location updates the first time data is loaded
        if (!m_locationUpdatedSubscribed)
        {
            locationController.locationUpdated.AddListener(OnLocationUpdated);
            m_locationUpdatedSubscribed = true;
        }

        if (loadDataButton != null) loadDataButton.interactable = false;

        GeoService.GetData(markerLayerUrl, locationController.Latitude, locationController.Longitude,
            markerLayerType, markerDistance, new[] { markerLayerId, markerLayerDisplay }, AddMarkers);
    }

    private void OnLocationUpdated()
    {
        // A new fix moves the geographic origin, so re-place existing markers before loading more.
        foreach (KeyValuePair<string, GameObject> entry in m_markers)
        {
            Vector2d c = m_markerCoordinates[entry.Key];
            entry.Value.transform.position = locationController.GeoToWorld(c.lat, c.lon, markerAltitude);
        }
        UpdateData();
    }

    private void AddMarkers(JSONNode features)
    {
        if (allMarkers == null || allMarkers.Count == 0) return;

        string geometryKey = markerLayerType == "polygon" ? "centroid" : "geometry";

        for (int i = 0; i < features.Count; i++)
        {
            JSONNode feature = features[i];
            JSONNode geometry = feature[geometryKey];
            string markerId = feature["attributes"][markerLayerId];

            // Skip features without an id or a location, and ones we already placed.
            if (markerId == null || geometry == null || !geometry.HasKey("x") || m_markers.ContainsKey(markerId))
                continue;

            var coordinate = new Vector2d { lat = geometry["y"].AsDouble, lon = geometry["x"].AsDouble };
            m_markers.Add(markerId, AddMarker(coordinate, feature["attributes"][markerLayerDisplay]));
            m_markerCoordinates.Add(markerId, coordinate);
        }
    }

    private GameObject AddMarker(Vector2d coordinate, string label)
    {
        Vector3 position = locationController.GeoToWorld(coordinate.lat, coordinate.lon, markerAltitude);

        GameObject marker = allMarkers[Random.Range(0, allMarkers.Count)];
        GameObject markerObject = Instantiate(marker, position, Quaternion.identity);
        markerObject.transform.localScale = new Vector3(markerScale, markerScale, markerScale);

        if (signPost != null)
        {
            GameObject sign = Instantiate(signPost, markerObject.transform);
            sign.transform.localPosition = Vector3.zero;
            GeoMarkerController controller = sign.GetComponent<GeoMarkerController>();
            if (controller != null) controller.markerLabel = label ?? "";
        }

        return markerObject;
    }
}
