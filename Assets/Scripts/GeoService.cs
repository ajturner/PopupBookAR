// Fetches features near a location from an ArcGIS Feature/Map Service layer.

using System;
using System.Collections;
using System.Globalization;
using UnityEngine;
using UnityEngine.Networking;
using SimpleJSON;

public class GeoService : MonoBehaviour
{
    // Stop paging after this many features so a dense layer can't flood the scene.
    private const int MaxFeatures = 2000;

    private static GeoService _instance;
    public static GeoService Instance { get { return _instance; } }

    void Awake()
    {
        _instance = this;
    }

    /// <summary>
    /// Query features within bufferDistance metres of a WGS84 location.
    /// The callback is invoked once per page of results with the "features" array.
    /// </summary>
    public static void GetData(string layerUrl, double latitude, double longitude, string geometryType,
        float bufferDistance, string[] outFields, Action<JSONNode> callback)
    {
        if (_instance == null)
        {
            Debug.LogError("GeoService: no instance in the scene");
            return;
        }

        var inv = CultureInfo.InvariantCulture;
        string query = layerUrl.TrimEnd('/') + "/query?f=json&where=1%3D1"
            + "&geometryType=esriGeometryPoint&inSR=4326&outSR=4326"
            + "&spatialRel=esriSpatialRelIntersects&units=esriSRUnit_Meter"
            + "&geometry=" + longitude.ToString("R", inv) + "," + latitude.ToString("R", inv)
            + "&distance=" + bufferDistance.ToString(inv)
            + "&outFields=" + UnityWebRequest.EscapeURL(string.Join(",", outFields))
            + (geometryType == "polygon" ? "&returnGeometry=false&returnCentroid=true" : "&returnGeometry=true");

        _instance.StartCoroutine(GetPages(query, callback));
    }

    private static IEnumerator GetPages(string query, Action<JSONNode> callback)
    {
        int offset = 0;
        while (offset < MaxFeatures)
        {
            string uri = offset == 0 ? query : query + "&resultOffset=" + offset;
            using (UnityWebRequest webRequest = UnityWebRequest.Get(uri))
            {
                yield return webRequest.SendWebRequest();

                if (webRequest.result != UnityWebRequest.Result.Success)
                {
                    Debug.LogWarning("GeoService: " + webRequest.error + " for " + uri);
                    yield break;
                }

                JSONNode json = JSON.Parse(webRequest.downloadHandler.text);
                if (json == null)
                {
                    Debug.LogWarning("GeoService: unparseable response for " + uri);
                    yield break;
                }

                // ArcGIS returns HTTP 200 with an "error" object for bad queries.
                if (json.HasKey("error"))
                {
                    Debug.LogWarning("GeoService: " + json["error"]["message"].Value + " for " + uri);
                    yield break;
                }

                JSONArray features = json["features"].AsArray;
                if (features == null || features.Count == 0) yield break;

                callback?.Invoke(features);

                if (!json["exceededTransferLimit"].AsBool) yield break;
                offset += features.Count;
            }
        }
    }
}
