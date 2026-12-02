using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;

/// <summary>
/// Shows a prefab on top of each tracked card. Prefabs are matched to cards by
/// name: the prefab name must equal the reference image name in the library.
/// </summary>
[RequireComponent(typeof(ARTrackedImageManager))]
public class TrackedImageInfoMultipleManager : MonoBehaviour
{
    [SerializeField]
    private Text imageTrackedText;

    [SerializeField]
    private GameObject[] arObjectsToPlace;

    [SerializeField]
    private Vector3 scaleFactor = new Vector3(0.1f, 0.1f, 0.1f);

    private ARTrackedImageManager m_TrackedImageManager;

    private readonly Dictionary<string, GameObject> arObjects = new Dictionary<string, GameObject>();

    void Awake()
    {
        m_TrackedImageManager = GetComponent<ARTrackedImageManager>();

        if (arObjectsToPlace == null) return;
        foreach (GameObject arObject in arObjectsToPlace)
        {
            if (arObject == null || arObjects.ContainsKey(arObject.name)) continue;

            GameObject newARObject = Instantiate(arObject, Vector3.zero, Quaternion.identity);
            newARObject.name = arObject.name;
            // Wait until the card is seen
            newARObject.SetActive(false);
            arObjects.Add(arObject.name, newARObject);
        }
    }

    void OnEnable()
    {
        m_TrackedImageManager.trackablesChanged.AddListener(OnTrackedImagesChanged);
    }

    void OnDisable()
    {
        m_TrackedImageManager.trackablesChanged.RemoveListener(OnTrackedImagesChanged);
    }

    void OnTrackedImagesChanged(ARTrackablesChangedEventArgs<ARTrackedImage> eventArgs)
    {
        foreach (ARTrackedImage trackedImage in eventArgs.added) UpdateARImage(trackedImage);
        foreach (ARTrackedImage trackedImage in eventArgs.updated) UpdateARImage(trackedImage);

        foreach (KeyValuePair<TrackableId, ARTrackedImage> removed in eventArgs.removed)
        {
            if (removed.Value != null) SetVisible(removed.Value.referenceImage.name, false);
        }
    }

    private void UpdateARImage(ARTrackedImage trackedImage)
    {
        string cardName = trackedImage.referenceImage.name;
        if (!arObjects.TryGetValue(cardName, out GameObject arObject)) return;

        // Cards that leave the camera view stay in the "updated" list with a
        // Limited/None tracking state rather than being removed, so hide them here.
        if (trackedImage.trackingState != TrackingState.Tracking)
        {
            arObject.SetActive(false);
            return;
        }

        if (imageTrackedText != null) imageTrackedText.text = cardName;

        arObject.transform.SetPositionAndRotation(trackedImage.transform.position, trackedImage.transform.rotation);
        arObject.transform.localScale = scaleFactor;
        arObject.SetActive(true);
    }

    private void SetVisible(string cardName, bool visible)
    {
        if (arObjects.TryGetValue(cardName, out GameObject arObject)) arObject.SetActive(visible);
    }
}
